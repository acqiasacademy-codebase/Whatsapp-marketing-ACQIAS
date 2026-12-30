-- Admin-only access hardening, atomic inbox counters and authoritative dashboard totals.
-- Apply after migrations 001 through 009.
-- Before signing in, set app_metadata.role = 'admin' for the intended admin user;
-- see the README for the exact SQL statement.

-- The initial schema granted every authenticated Supabase user unrestricted reads
-- of contacts, messages and conversations. The application accesses business data
-- through server routes using service_role, so browser-session reads are not needed.
DO $$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'contacts', 'templates', 'campaigns', 'campaign_recipients',
    'conversations', 'messages', 'message_events'
  ] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', 'authenticated can read ' || table_name, table_name);
  END LOOP;
END $$;

-- Storage uploads must also come from an account explicitly marked as an admin.
DROP POLICY IF EXISTS "Authenticated users can upload campaign media to own folder" ON storage.objects;
DROP POLICY IF EXISTS "Admins can upload campaign media to own folder" ON storage.objects;
CREATE POLICY "Admins can upload campaign media to own folder"
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'campaign-media'
  AND (auth.jwt() -> 'app_metadata' ->> 'role') = 'admin'
  AND (storage.foldername(name))[1] = (SELECT auth.uid()::text)
);

-- Preserve requests with an ambiguous network outcome. Retrying one blindly can
-- send a duplicate if Meta accepted the request but the HTTP response was lost.
ALTER TABLE public.campaign_recipients
  DROP CONSTRAINT IF EXISTS campaign_recipients_status_check;
ALTER TABLE public.campaign_recipients
  ADD CONSTRAINT campaign_recipients_status_check
  CHECK (status IN ('queued', 'processing', 'sent', 'delivered', 'read', 'failed', 'unknown', 'cancelled'));
ALTER TABLE public.campaigns
  ADD COLUMN IF NOT EXISTS unknown_count integer NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION public.refresh_campaign_stats(p_campaign_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  remaining_count integer;
  failed_count integer;
BEGIN
  UPDATE public.campaigns c
  SET
    sent_count = (SELECT COUNT(*) FROM public.campaign_recipients r WHERE r.campaign_id = p_campaign_id AND r.status IN ('sent', 'delivered', 'read')),
    delivered_count = (SELECT COUNT(*) FROM public.campaign_recipients r WHERE r.campaign_id = p_campaign_id AND r.status = 'delivered'),
    read_count = (SELECT COUNT(*) FROM public.campaign_recipients r WHERE r.campaign_id = p_campaign_id AND r.status = 'read'),
    failed_count = (SELECT COUNT(*) FROM public.campaign_recipients r WHERE r.campaign_id = p_campaign_id AND r.status = 'failed'),
    unknown_count = (SELECT COUNT(*) FROM public.campaign_recipients r WHERE r.campaign_id = p_campaign_id AND r.status = 'unknown')
  WHERE c.id = p_campaign_id;

  SELECT COUNT(*) INTO remaining_count
  FROM public.campaign_recipients
  WHERE campaign_id = p_campaign_id AND status IN ('queued', 'processing');

  SELECT COUNT(*) INTO failed_count
  FROM public.campaign_recipients
  WHERE campaign_id = p_campaign_id AND status = 'failed';

  IF remaining_count = 0 THEN
    UPDATE public.campaigns
    SET status = CASE WHEN failed_count = total_recipients AND total_recipients > 0 THEN 'failed' ELSE 'completed' END,
        completed_at = COALESCE(completed_at, now())
    WHERE id = p_campaign_id AND status NOT IN ('cancelled', 'draft');
  ELSE
    UPDATE public.campaigns
    SET status = 'running', started_at = COALESCE(started_at, now())
    WHERE id = p_campaign_id AND status = 'queued';
  END IF;
END;
$$;

-- Dedupe retried WhatsApp delivery/read callbacks. The provider timestamp + WAMID
-- + status form a stable webhook-event identity for the same status transition.
ALTER TABLE public.message_events ADD COLUMN IF NOT EXISTS event_key text;
WITH ranked_events AS (
  SELECT id,
         row_number() OVER (
           PARTITION BY wamid, status, COALESCE(payload ->> 'timestamp', '')
           ORDER BY received_at, id
         ) AS duplicate_number
  FROM public.message_events
)
DELETE FROM public.message_events e
USING ranked_events r
WHERE e.id = r.id AND r.duplicate_number > 1;
UPDATE public.message_events
SET event_key = md5(wamid || '|' || status || '|' || COALESCE(payload ->> 'timestamp', ''))
WHERE event_key IS NULL;
ALTER TABLE public.message_events ALTER COLUMN event_key SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS message_events_event_key_uidx
  ON public.message_events(event_key);

-- Increment unread counts atomically, so concurrent inbound webhooks cannot
-- overwrite one another with a stale read-modify-write value.
CREATE OR REPLACE FUNCTION public.increment_conversation_unread(
  p_conversation_id uuid,
  p_message_time timestamptz,
  p_preview text
)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE public.conversations c
  SET unread_count = c.unread_count + 1,
      last_message_at = CASE
        WHEN c.last_message_at IS NULL OR p_message_time >= c.last_message_at THEN p_message_time
        ELSE c.last_message_at
      END,
      last_message_preview = CASE
        WHEN c.last_message_at IS NULL OR p_message_time >= c.last_message_at THEN left(COALESCE(p_preview, ''), 180)
        ELSE c.last_message_preview
      END,
      updated_at = now()
  WHERE c.id = p_conversation_id;
$$;

-- Campaign recipients are the authoritative send ledger for campaign sends.
-- The messages table is used for inbox/template/test sends and for retained
-- messages whose campaign recipient row was removed with a deleted campaign.
-- This union prevents dashboard under-counting if a worker saved the recipient
-- WAMID but the secondary messages-history insert failed.
CREATE OR REPLACE FUNCTION public.get_dashboard_overview_v2()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
WITH day_series AS (
  SELECT generate_series((current_date - 6)::timestamp, current_date::timestamp, interval '1 day')::date AS day
), outbound_ledger AS (
  SELECT r.status, COALESCE(r.sent_at, r.queued_at) AS occurred_at
  FROM public.campaign_recipients r
  WHERE r.status IN ('sent', 'delivered', 'read', 'failed', 'unknown')
  UNION ALL
  SELECT m.status, m.created_at AS occurred_at
  FROM public.messages m
  WHERE m.direction = 'outbound'
    AND m.recipient_id IS NULL
), chart_rows AS (
  SELECT d.day, COUNT(o.occurred_at)::integer AS sent
  FROM day_series d
  LEFT JOIN outbound_ledger o
    ON o.occurred_at >= d.day::timestamptz
   AND o.occurred_at < (d.day + 1)::timestamptz
   AND o.status IN ('sent', 'delivered', 'read')
  GROUP BY d.day
), message_totals AS (
  SELECT
    COUNT(*)::bigint AS attempted,
    COUNT(*) FILTER (WHERE status IN ('sent', 'delivered', 'read'))::bigint AS accepted,
    COUNT(*) FILTER (WHERE status IN ('sending', 'sent'))::bigint AS pending,
    COUNT(*) FILTER (WHERE status = 'delivered')::bigint AS delivered,
    COUNT(*) FILTER (WHERE status = 'read')::bigint AS read,
    COUNT(*) FILTER (WHERE status = 'failed')::bigint AS failed,
    COUNT(*) FILTER (WHERE status = 'unknown')::bigint AS unknown
  FROM outbound_ledger
)
SELECT jsonb_build_object(
  'stats', jsonb_build_object(
    'contacts', (SELECT COUNT(*) FROM public.contacts),
    'optedIn', (SELECT COUNT(*) FROM public.contacts WHERE opted_in = true AND unsubscribed_at IS NULL),
    'campaigns', (SELECT COUNT(*) FROM public.campaigns),
    'attempted', mt.attempted,
    'sent', mt.accepted,
    'pending', mt.pending,
    'delivered', mt.delivered,
    'read', mt.read,
    'failed', mt.failed,
    'unknown', mt.unknown,
    'deliveryRate', CASE WHEN mt.accepted > 0
      THEN round(((mt.delivered + mt.read)::numeric / mt.accepted) * 100)::integer
      ELSE 0 END
  ),
  'chart', COALESCE((
    SELECT jsonb_agg(jsonb_build_object('day', to_char(day, 'Dy'), 'sent', sent) ORDER BY day)
    FROM chart_rows
  ), '[]'::jsonb),
  'recentCampaigns', COALESCE((
    SELECT jsonb_agg(to_jsonb(recent) ORDER BY recent.created_at DESC, recent.id DESC)
    FROM (
      SELECT id, name, status, total_recipients, sent_count, delivered_count,
             read_count, failed_count, unknown_count, created_at
      FROM public.campaigns
      ORDER BY created_at DESC, id DESC
      LIMIT 5
    ) recent
  ), '[]'::jsonb)
)
FROM message_totals mt;
$$;

REVOKE ALL ON FUNCTION public.increment_conversation_unread(uuid, timestamptz, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.increment_conversation_unread(uuid, timestamptz, text) TO service_role;
REVOKE ALL ON FUNCTION public.get_dashboard_overview_v2() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_dashboard_overview_v2() TO service_role;


CREATE OR REPLACE FUNCTION public.get_campaign_report()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
WITH campaign_rows AS (
  SELECT id, name, template_name, status, total_recipients, sent_count,
         delivered_count, read_count, failed_count, unknown_count, created_at, completed_at
  FROM public.campaigns
  ORDER BY created_at DESC, id DESC
  LIMIT 250
), totals AS (
  SELECT
    COUNT(*)::bigint AS total_campaigns,
    COALESCE(SUM(total_recipients), 0)::bigint AS recipients,
    COALESCE(SUM(sent_count), 0)::bigint AS sent,
    COALESCE(SUM(delivered_count), 0)::bigint AS delivered,
    COALESCE(SUM(read_count), 0)::bigint AS read,
    COALESCE(SUM(failed_count), 0)::bigint AS failed,
    COALESCE(SUM(unknown_count), 0)::bigint AS unknown
  FROM public.campaigns
)
SELECT jsonb_build_object(
  'campaigns', COALESCE((
    SELECT jsonb_agg(to_jsonb(c) ORDER BY c.created_at DESC, c.id DESC)
    FROM campaign_rows c
  ), '[]'::jsonb),
  'totals', jsonb_build_object(
    'recipients', t.recipients,
    'sent', t.sent,
    'delivered', t.delivered,
    'read', t.read,
    'failed', t.failed,
    'unknown', t.unknown
  ),
  'totalCampaigns', t.total_campaigns,
  'partial', t.total_campaigns > (SELECT COUNT(*) FROM campaign_rows),
  'reportLimit', 250,
  'summaryScope', 'all'
)
FROM totals t;
$$;

REVOKE ALL ON FUNCTION public.refresh_campaign_stats(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_campaign_stats(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.get_campaign_report() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_campaign_report() TO service_role;

-- Do not blindly retry recipients that were in-flight when a worker disappeared.
-- Meta may have accepted a send just before the worker was terminated and before
-- it could persist the WAMID. Mark stale in-flight rows unknown for manual review.
CREATE OR REPLACE FUNCTION public.claim_campaign_recipients(p_limit integer DEFAULT 5)
RETURNS SETOF public.campaign_recipients
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  stale_row record;
BEGIN
  FOR stale_row IN
    UPDATE public.campaign_recipients
    SET status = 'unknown',
        processing_started_at = NULL,
        retry_after = NULL,
        error_message = concat_ws(' | ', NULLIF(error_message, ''),
          'Worker stopped while this recipient was processing. Verify WhatsApp Manager before any manual resend.')
    WHERE status = 'processing'
      AND (processing_started_at IS NULL OR processing_started_at < now() - interval '30 minutes')
    RETURNING campaign_id
  LOOP
    PERFORM public.refresh_campaign_stats(stale_row.campaign_id);
  END LOOP;

  RETURN QUERY
  WITH picked AS (
    SELECT cr.id
    FROM public.campaign_recipients cr
    JOIN public.campaigns c ON c.id = cr.campaign_id
    WHERE cr.status = 'queued'
      AND (cr.retry_after IS NULL OR cr.retry_after <= now())
      AND c.status IN ('queued', 'running')
    ORDER BY cr.queued_at ASC
    FOR UPDATE OF cr SKIP LOCKED
    LIMIT greatest(1, least(p_limit, 25))
  ), updated AS (
    UPDATE public.campaign_recipients cr
    SET status = 'processing',
        attempt_count = cr.attempt_count + 1,
        retry_after = NULL,
        processing_started_at = now()
    FROM picked
    WHERE cr.id = picked.id
    RETURNING cr.*
  )
  SELECT * FROM updated;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_campaign_recipients(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_campaign_recipients(integer) TO service_role;

-- Apply WhatsApp status events atomically to message history and campaign
-- recipients. Conditional transitions prevent concurrent/out-of-order webhook
-- deliveries from regressing read/delivered/failed state.
CREATE OR REPLACE FUNCTION public.apply_whatsapp_status(
  p_wamid text,
  p_status text,
  p_event_at timestamptz,
  p_error text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  linked_recipient_id uuid;
  linked_campaign_id uuid;
  recipient_campaign_id uuid;
BEGIN
  IF p_status NOT IN ('sent', 'delivered', 'read', 'failed') THEN
    RETURN NULL;
  END IF;

  UPDATE public.messages m
  SET status = CASE
        WHEN m.status = 'unknown' THEN p_status
        WHEN m.status = 'failed' AND p_status <> 'failed' THEN m.status
        WHEN p_status = 'failed' AND m.status IN ('delivered', 'read') THEN m.status
        WHEN p_status = 'sent' AND m.status IN ('delivered', 'read', 'failed') THEN m.status
        WHEN p_status = 'delivered' AND m.status IN ('read', 'failed') THEN m.status
        ELSE p_status
      END,
      sent_at = CASE WHEN p_status = 'sent' AND m.status IN ('sending', 'received', 'unknown') THEN p_event_at ELSE m.sent_at END,
      delivered_at = CASE WHEN p_status = 'delivered' AND m.status NOT IN ('read', 'failed') THEN COALESCE(m.delivered_at, p_event_at) ELSE m.delivered_at END,
      read_at = CASE WHEN p_status = 'read' AND m.status <> 'failed' THEN COALESCE(m.read_at, p_event_at) ELSE m.read_at END,
      error_message = CASE WHEN p_status = 'failed' AND m.status NOT IN ('delivered', 'read') THEN p_error ELSE m.error_message END
  WHERE m.wamid = p_wamid AND m.direction = 'outbound'
  RETURNING m.recipient_id, m.campaign_id INTO linked_recipient_id, linked_campaign_id;

  IF linked_recipient_id IS NOT NULL THEN
    UPDATE public.campaign_recipients r
    SET status = CASE
          WHEN r.status = 'unknown' THEN p_status
          WHEN r.status = 'failed' AND p_status <> 'failed' THEN r.status
          WHEN p_status = 'failed' AND r.status IN ('delivered', 'read') THEN r.status
          WHEN p_status = 'sent' AND r.status IN ('delivered', 'read', 'failed') THEN r.status
          WHEN p_status = 'delivered' AND r.status IN ('read', 'failed') THEN r.status
          ELSE p_status
        END,
        processing_started_at = NULL,
        sent_at = CASE WHEN p_status = 'sent' AND r.status IN ('processing', 'unknown') THEN p_event_at ELSE r.sent_at END,
        delivered_at = CASE WHEN p_status = 'delivered' AND r.status NOT IN ('read', 'failed') THEN COALESCE(r.delivered_at, p_event_at) ELSE r.delivered_at END,
        read_at = CASE WHEN p_status = 'read' AND r.status <> 'failed' THEN COALESCE(r.read_at, p_event_at) ELSE r.read_at END,
        failed_at = CASE WHEN p_status = 'failed' AND r.status NOT IN ('delivered', 'read') THEN p_event_at ELSE r.failed_at END,
        error_message = CASE WHEN p_status = 'failed' AND r.status NOT IN ('delivered', 'read') THEN p_error ELSE r.error_message END
    WHERE r.id = linked_recipient_id
    RETURNING r.campaign_id INTO recipient_campaign_id;
  ELSE
    UPDATE public.campaign_recipients r
    SET status = CASE
          WHEN r.status = 'unknown' THEN p_status
          WHEN r.status = 'failed' AND p_status <> 'failed' THEN r.status
          WHEN p_status = 'failed' AND r.status IN ('delivered', 'read') THEN r.status
          WHEN p_status = 'sent' AND r.status IN ('delivered', 'read', 'failed') THEN r.status
          WHEN p_status = 'delivered' AND r.status IN ('read', 'failed') THEN r.status
          ELSE p_status
        END,
        processing_started_at = NULL,
        sent_at = CASE WHEN p_status = 'sent' AND r.status IN ('processing', 'unknown') THEN p_event_at ELSE r.sent_at END,
        delivered_at = CASE WHEN p_status = 'delivered' AND r.status NOT IN ('read', 'failed') THEN COALESCE(r.delivered_at, p_event_at) ELSE r.delivered_at END,
        read_at = CASE WHEN p_status = 'read' AND r.status <> 'failed' THEN COALESCE(r.read_at, p_event_at) ELSE r.read_at END,
        failed_at = CASE WHEN p_status = 'failed' AND r.status NOT IN ('delivered', 'read') THEN p_event_at ELSE r.failed_at END,
        error_message = CASE WHEN p_status = 'failed' AND r.status NOT IN ('delivered', 'read') THEN p_error ELSE r.error_message END
    WHERE r.wamid = p_wamid
    RETURNING r.campaign_id INTO recipient_campaign_id;
  END IF;

  recipient_campaign_id := COALESCE(recipient_campaign_id, linked_campaign_id);
  IF recipient_campaign_id IS NOT NULL THEN
    PERFORM public.refresh_campaign_stats(recipient_campaign_id);
  END IF;
  RETURN recipient_campaign_id;
END;
$$;

REVOKE ALL ON FUNCTION public.apply_whatsapp_status(text, text, timestamptz, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_whatsapp_status(text, text, timestamptz, text) TO service_role;
