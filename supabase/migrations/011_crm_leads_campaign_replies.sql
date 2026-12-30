-- CRM leads, internal activity notes, follow-up dates and campaign reply attribution.
-- Apply after migrations 001 through 010.

-- Correct legacy India-first imports where a bare 10-digit Indian mobile was stored as +<10 digits>.
-- Rows that would collide with an already-canonical +91 row are left untouched for manual review.
UPDATE public.contacts legacy
SET phone = '+91' || regexp_replace(legacy.phone, '[^0-9]', '', 'g')
WHERE legacy.phone ~ '^\+?[6-9][0-9]{9}$'
  AND NOT EXISTS (
    SELECT 1 FROM public.contacts canonical
    WHERE canonical.id <> legacy.id
      AND canonical.phone = '+91' || regexp_replace(legacy.phone, '[^0-9]', '', 'g')
  );

-- Keep the stored destination number canonical for queued and historical recipient rows too.
UPDATE public.campaign_recipients legacy
SET phone = '+91' || regexp_replace(legacy.phone, '[^0-9]', '', 'g')
WHERE legacy.phone ~ '^\+?[6-9][0-9]{9}$';

CREATE TABLE IF NOT EXISTS public.leads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_id uuid NOT NULL UNIQUE REFERENCES public.contacts(id) ON DELETE CASCADE,
  conversation_id uuid UNIQUE REFERENCES public.conversations(id) ON DELETE SET NULL,
  stage text NOT NULL DEFAULT 'new'
    CHECK (stage IN ('new', 'contacted', 'follow_up', 'proposal', 'won', 'lost')),
  source text NOT NULL DEFAULT 'manual',
  assigned_to uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  follow_up_at timestamptz,
  last_contacted_at timestamptz,
  last_campaign_id uuid REFERENCES public.campaigns(id) ON DELETE SET NULL,
  last_campaign_reply_at timestamptz,
  converted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.lead_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id uuid NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  conversation_id uuid REFERENCES public.conversations(id) ON DELETE SET NULL,
  author_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  note text NOT NULL CHECK (char_length(note) BETWEEN 1 AND 5000),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.campaign_replies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id uuid NOT NULL REFERENCES public.campaigns(id) ON DELETE CASCADE,
  recipient_id uuid NOT NULL REFERENCES public.campaign_recipients(id) ON DELETE CASCADE,
  lead_id uuid REFERENCES public.leads(id) ON DELETE SET NULL,
  contact_id uuid NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  inbound_message_id uuid NOT NULL UNIQUE REFERENCES public.messages(id) ON DELETE CASCADE,
  replied_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS leads_stage_updated_idx ON public.leads(stage, updated_at DESC);
CREATE INDEX IF NOT EXISTS leads_follow_up_idx ON public.leads(follow_up_at) WHERE follow_up_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS lead_notes_lead_created_idx ON public.lead_notes(lead_id, created_at DESC);
CREATE INDEX IF NOT EXISTS campaign_replies_campaign_idx ON public.campaign_replies(campaign_id, replied_at DESC);
CREATE INDEX IF NOT EXISTS campaign_replies_lead_idx ON public.campaign_replies(lead_id, replied_at DESC);

ALTER TABLE public.leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lead_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.campaign_replies ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.leads, public.lead_notes, public.campaign_replies FROM anon, authenticated;
GRANT ALL ON public.leads, public.lead_notes, public.campaign_replies TO service_role;

-- Each WhatsApp conversation is also a CRM lead. Existing conversations are backfilled.
CREATE OR REPLACE FUNCTION public.ensure_lead_for_conversation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.leads (contact_id, conversation_id, stage, source, last_contacted_at)
  VALUES (NEW.contact_id, NEW.id, 'new', 'whatsapp', now())
  ON CONFLICT (contact_id) DO UPDATE
    SET conversation_id = COALESCE(public.leads.conversation_id, EXCLUDED.conversation_id),
        source = CASE WHEN public.leads.source = 'manual' THEN 'whatsapp' ELSE public.leads.source END,
        updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS conversations_create_lead ON public.conversations;
CREATE TRIGGER conversations_create_lead
AFTER INSERT ON public.conversations
FOR EACH ROW EXECUTE FUNCTION public.ensure_lead_for_conversation();

INSERT INTO public.leads (contact_id, conversation_id, stage, source, last_contacted_at)
SELECT c.contact_id, c.id, 'new', 'whatsapp', c.last_message_at
FROM public.conversations c
ON CONFLICT (contact_id) DO UPDATE
SET conversation_id = COALESCE(public.leads.conversation_id, EXCLUDED.conversation_id),
    updated_at = now();

-- Attribute an inbound message to the most recently sent campaign for that contact
-- when it arrives within seven days. This is attribution, not proof of causation.
CREATE OR REPLACE FUNCTION public.attribute_inbound_campaign_reply()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  matched public.campaign_recipients%ROWTYPE;
  matched_lead_id uuid;
BEGIN
  IF NEW.direction <> 'inbound' THEN
    RETURN NEW;
  END IF;

  SELECT id INTO matched_lead_id
  FROM public.leads
  WHERE contact_id = NEW.contact_id
  LIMIT 1;

  SELECT cr.* INTO matched
  FROM public.campaign_recipients cr
  WHERE cr.contact_id = NEW.contact_id
    AND cr.status IN ('sent', 'delivered', 'read')
    AND cr.sent_at IS NOT NULL
    AND cr.sent_at <= NEW.created_at
    AND cr.sent_at >= NEW.created_at - interval '7 days'
  ORDER BY cr.sent_at DESC
  LIMIT 1;

  IF matched.id IS NOT NULL THEN
    INSERT INTO public.campaign_replies (
      campaign_id, recipient_id, lead_id, contact_id, inbound_message_id, replied_at
    ) VALUES (
      matched.campaign_id, matched.id, matched_lead_id, NEW.contact_id, NEW.id, NEW.created_at
    ) ON CONFLICT (inbound_message_id) DO NOTHING;

    UPDATE public.leads
    SET last_campaign_id = matched.campaign_id,
        last_campaign_reply_at = NEW.created_at,
        updated_at = now()
    WHERE contact_id = NEW.contact_id;
  END IF;

  UPDATE public.leads
  SET last_contacted_at = NEW.created_at,
      updated_at = now()
  WHERE contact_id = NEW.contact_id;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS messages_attribute_campaign_reply ON public.messages;
CREATE TRIGGER messages_attribute_campaign_reply
AFTER INSERT ON public.messages
FOR EACH ROW EXECUTE FUNCTION public.attribute_inbound_campaign_reply();

-- Trigger functions are callable by triggers, not exposed as public RPC endpoints.
REVOKE ALL ON FUNCTION public.ensure_lead_for_conversation() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.attribute_inbound_campaign_reply() FROM PUBLIC, anon, authenticated;
