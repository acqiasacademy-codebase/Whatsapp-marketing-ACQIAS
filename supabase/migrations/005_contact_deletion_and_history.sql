-- Permanent contact deletion that preserves campaign delivery aggregates while
-- removing identifying contact details and the contact's inbox history.

alter table public.campaign_recipients
  add column if not exists contact_name text not null default 'Unknown contact';

update public.campaign_recipients cr
set contact_name = coalesce(nullif(c.name, ''), 'Unknown contact')
from public.contacts c
where cr.contact_id = c.id
  and (cr.contact_name = 'Unknown contact' or cr.contact_name is null);

-- A campaign recipient is a durable delivery record, not a live contact link.
-- Keep it after contact deletion so campaign totals and delivery status remain valid.
alter table public.campaign_recipients
  alter column contact_id drop not null;

alter table public.campaign_recipients
  drop constraint if exists campaign_recipients_contact_id_fkey;

alter table public.campaign_recipients
  add constraint campaign_recipients_contact_id_fkey
  foreign key (contact_id) references public.contacts(id) on delete set null;

-- The RPC makes anonymisation and contact removal atomic. The existing foreign keys
-- cascade the contact's conversations and message history.
create or replace function public.delete_contact_and_anonymize(p_contact_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_campaign_id uuid;
begin
  -- Stop any recipient that has not been accepted by Meta yet. A request already
  -- in flight cannot be recalled, but queued work is removed from the send queue.
  for v_campaign_id in
    select distinct campaign_id
    from public.campaign_recipients
    where contact_id = p_contact_id
  loop
    update public.campaign_recipients
    set contact_id = null,
        contact_name = 'Deleted contact',
        phone = 'Deleted contact',
        status = case when status in ('queued', 'processing') then 'cancelled' else status end,
        processing_started_at = null,
        retry_after = null,
        error_message = case when status in ('queued', 'processing')
          then 'Contact was deleted before this message could be sent.'
          else error_message end
    where contact_id = p_contact_id
      and campaign_id = v_campaign_id;

    perform public.refresh_campaign_stats(v_campaign_id);
  end loop;

  delete from public.contacts where id = p_contact_id;
  return found;
end;
$$;

revoke all on function public.delete_contact_and_anonymize(uuid) from public, anon, authenticated;
grant execute on function public.delete_contact_and_anonymize(uuid) to service_role;
