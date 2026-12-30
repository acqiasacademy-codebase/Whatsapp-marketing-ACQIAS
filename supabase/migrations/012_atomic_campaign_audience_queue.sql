-- Queue a campaign and its exact recipient snapshot in one database transaction.
-- New contacts are created only when the user confirms that the uploaded audience
-- has valid WhatsApp marketing consent. Existing opt-outs are never reactivated.

CREATE OR REPLACE FUNCTION public.queue_campaign_with_recipients(
  p_campaign jsonb,
  p_new_contacts jsonb,
  p_recipient_phones jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_campaign_id uuid;
  v_item jsonb;
  v_phone text;
  v_contact_id uuid;
  v_contact_name text;
  v_opted_in boolean;
  v_unsubscribed_at timestamptz;
  v_queued integer := 0;
  v_now timestamptz := now();
BEGIN
  IF jsonb_typeof(p_campaign) <> 'object'
     OR jsonb_typeof(p_new_contacts) <> 'array'
     OR jsonb_typeof(p_recipient_phones) <> 'array' THEN
    RAISE EXCEPTION 'Invalid campaign queue payload.';
  END IF;

  INSERT INTO public.campaigns (
    name, template_id, template_name, template_language,
    variable_mapping, button_variable_mapping,
    header_media_url, header_media_path, header_media_file_name,
    header_media_mime_type, header_media_meta_id, header_media_meta_id_created_at,
    audience, status, total_recipients
  ) VALUES (
    p_campaign->>'name',
    NULLIF(p_campaign->>'template_id', '')::uuid,
    p_campaign->>'template_name',
    p_campaign->>'template_language',
    COALESCE(p_campaign->'variable_mapping', '[]'::jsonb),
    COALESCE(p_campaign->'button_variable_mapping', '[]'::jsonb),
    NULLIF(p_campaign->>'header_media_url', ''),
    NULLIF(p_campaign->>'header_media_path', ''),
    NULLIF(p_campaign->>'header_media_file_name', ''),
    NULLIF(p_campaign->>'header_media_mime_type', ''),
    NULL,
    NULL,
    COALESCE(p_campaign->'audience', '{"type":"all_opted_in"}'::jsonb),
    'draft',
    0
  ) RETURNING id INTO v_campaign_id;

  -- Insert only the new rows explicitly selected in the campaign preview.
  FOR v_item IN SELECT value FROM jsonb_array_elements(p_new_contacts)
  LOOP
    v_phone := v_item->>'phone';
    IF v_phone IS NULL OR v_phone !~ '^[+][1-9][0-9]{7,14}$'
       OR COALESCE((v_item->>'opted_in')::boolean, false) IS NOT TRUE THEN
      RAISE EXCEPTION 'A selected new contact has an invalid number or no marketing consent.';
    END IF;

    INSERT INTO public.contacts (
      name, phone, email, tags, opted_in, opt_in_source, opted_in_at,
      unsubscribed_at, custom_fields, updated_at
    ) VALUES (
      COALESCE(NULLIF(v_item->>'name', ''), 'Unknown contact'),
      v_phone,
      NULLIF(v_item->>'email', ''),
      ARRAY(SELECT jsonb_array_elements_text(COALESCE(v_item->'tags', '[]'::jsonb))),
      true,
      'campaign_csv_import',
      v_now,
      NULL,
      COALESCE(v_item->'custom_fields', '{}'::jsonb),
      v_now
    ) ON CONFLICT (phone) DO NOTHING;

    -- If a concurrent insert won the race, it must still have active consent.
    SELECT id, opted_in, unsubscribed_at INTO v_contact_id, v_opted_in, v_unsubscribed_at
    FROM public.contacts WHERE phone = v_phone;
    IF v_contact_id IS NULL OR v_opted_in IS NOT TRUE OR v_unsubscribed_at IS NOT NULL THEN
      RAISE EXCEPTION 'A selected contact is no longer eligible for marketing messages.';
    END IF;
  END LOOP;

  -- Resolve the exact selected phone snapshot, rechecking consent inside this transaction.
  FOR v_phone IN
    SELECT DISTINCT value FROM jsonb_array_elements_text(p_recipient_phones)
  LOOP
    SELECT id, name, opted_in, unsubscribed_at
      INTO v_contact_id, v_contact_name, v_opted_in, v_unsubscribed_at
    FROM public.contacts
    WHERE phone = v_phone
    FOR SHARE;

    IF v_contact_id IS NULL OR v_opted_in IS NOT TRUE OR v_unsubscribed_at IS NOT NULL THEN
      RAISE EXCEPTION 'A selected recipient is missing or no longer has active marketing consent.';
    END IF;

    INSERT INTO public.campaign_recipients (campaign_id, contact_id, contact_name, phone)
    VALUES (v_campaign_id, v_contact_id, COALESCE(NULLIF(v_contact_name, ''), 'Unknown contact'), v_phone);
    v_queued := v_queued + 1;
  END LOOP;

  IF v_queued = 0 THEN
    RAISE EXCEPTION 'There are no eligible recipients to queue.';
  END IF;

  UPDATE public.campaigns
  SET total_recipients = v_queued, status = 'queued'
  WHERE id = v_campaign_id;

  RETURN jsonb_build_object(
    'campaignId', v_campaign_id,
    'queued', v_queued,
    'message', 'Campaign queued. The worker will begin sending shortly.'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.queue_campaign_with_recipients(jsonb, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.queue_campaign_with_recipients(jsonb, jsonb, jsonb) TO service_role;
