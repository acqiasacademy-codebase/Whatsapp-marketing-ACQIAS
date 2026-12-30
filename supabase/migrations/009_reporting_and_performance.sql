-- Reporting, analytics and contact-tag lookup improvements.
-- Apply after migrations 001 through 008.

create index if not exists messages_outbound_created_idx
  on public.messages (created_at desc)
  where direction = 'outbound';

create index if not exists messages_outbound_status_idx
  on public.messages (status)
  where direction = 'outbound';

create index if not exists message_events_wamid_received_idx
  on public.message_events (wamid, received_at desc);

create index if not exists contacts_tags_gin_idx
  on public.contacts using gin (tags);

-- Keep delivered_count and read_count mutually exclusive. Older versions
-- counted read recipients in both columns, which made charts double count.
create or replace function public.refresh_campaign_stats(p_campaign_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  remaining_count integer;
  failed_count integer;
begin
  update public.campaigns c
  set
    sent_count = (select count(*) from public.campaign_recipients r where r.campaign_id = p_campaign_id and r.status in ('sent','delivered','read')),
    delivered_count = (select count(*) from public.campaign_recipients r where r.campaign_id = p_campaign_id and r.status = 'delivered'),
    read_count = (select count(*) from public.campaign_recipients r where r.campaign_id = p_campaign_id and r.status = 'read'),
    failed_count = (select count(*) from public.campaign_recipients r where r.campaign_id = p_campaign_id and r.status = 'failed')
  where c.id = p_campaign_id;

  select count(*) into remaining_count
  from public.campaign_recipients
  where campaign_id = p_campaign_id and status in ('queued','processing');

  select count(*) into failed_count
  from public.campaign_recipients
  where campaign_id = p_campaign_id and status = 'failed';

  if remaining_count = 0 then
    update public.campaigns
    set status = case when failed_count = total_recipients and total_recipients > 0 then 'failed' else 'completed' end,
        completed_at = coalesce(completed_at, now())
    where id = p_campaign_id and status not in ('cancelled','draft');
  else
    update public.campaigns
    set status = 'running', started_at = coalesce(started_at, now())
    where id = p_campaign_id and status = 'queued';
  end if;
end;
$$;

-- Correct existing aggregate columns once so reports do not double count reads.
with recipient_totals as (
  select
    campaign_id,
    count(*) filter (where status in ('sent','delivered','read'))::integer as sent_count,
    count(*) filter (where status = 'delivered')::integer as delivered_count,
    count(*) filter (where status = 'read')::integer as read_count,
    count(*) filter (where status = 'failed')::integer as failed_count
  from public.campaign_recipients
  group by campaign_id
)
update public.campaigns c
set
  sent_count = coalesce(r.sent_count, 0),
  delivered_count = coalesce(r.delivered_count, 0),
  read_count = coalesce(r.read_count, 0),
  failed_count = coalesce(r.failed_count, 0)
from (select c2.id, rt.* from public.campaigns c2 left join recipient_totals rt on rt.campaign_id = c2.id) r
where c.id = r.id;

create or replace function public.get_dashboard_overview()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
with day_series as (
  select generate_series((current_date - 6)::timestamp, current_date::timestamp, interval '1 day')::date as day
),
chart_rows as (
  select
    d.day,
    count(m.id)::integer as sent
  from day_series d
  left join public.messages m
    on m.direction = 'outbound'
   and m.created_at >= d.day::timestamptz
   and m.created_at < (d.day + 1)::timestamptz
  group by d.day
),
message_totals as (
  select
    count(*)::bigint as attempted,
    count(*) filter (where status in ('sent','delivered','read'))::bigint as accepted,
    count(*) filter (where status = 'sent')::bigint as pending,
    count(*) filter (where status = 'delivered')::bigint as delivered,
    count(*) filter (where status = 'read')::bigint as read,
    count(*) filter (where status = 'failed')::bigint as failed
  from public.messages
  where direction = 'outbound'
)
select jsonb_build_object(
  'stats', jsonb_build_object(
    'contacts', (select count(*) from public.contacts),
    'optedIn', (select count(*) from public.contacts where opted_in = true and unsubscribed_at is null),
    'campaigns', (select count(*) from public.campaigns),
    'attempted', mt.attempted,
    'sent', mt.accepted,
    'pending', mt.pending,
    'delivered', mt.delivered,
    'read', mt.read,
    'failed', mt.failed,
    'deliveryRate', case when mt.accepted > 0 then round(((mt.delivered + mt.read)::numeric / mt.accepted) * 100)::integer else 0 end
  ),
  'chart', coalesce((
    select jsonb_agg(jsonb_build_object('day', to_char(day, 'Dy'), 'sent', sent) order by day)
    from chart_rows
  ), '[]'::jsonb),
  'recentCampaigns', coalesce((
    select jsonb_agg(to_jsonb(recent) order by recent.created_at desc, recent.id desc)
    from (
      select id, name, status, total_recipients, sent_count, delivered_count, read_count, failed_count, created_at
      from public.campaigns
      order by created_at desc, id desc
      limit 5
    ) recent
  ), '[]'::jsonb)
)
from message_totals mt;
$$;

create or replace function public.get_campaign_report()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
with campaign_rows as (
  select id, name, template_name, status, total_recipients, sent_count,
         delivered_count, read_count, failed_count, created_at, completed_at
  from public.campaigns
  order by created_at desc, id desc
  limit 250
), totals as (
  select
    count(*)::bigint as total_campaigns,
    coalesce(sum(total_recipients), 0)::bigint as recipients,
    coalesce(sum(sent_count), 0)::bigint as sent,
    coalesce(sum(delivered_count), 0)::bigint as delivered,
    coalesce(sum(read_count), 0)::bigint as read,
    coalesce(sum(failed_count), 0)::bigint as failed
  from public.campaigns
)
select jsonb_build_object(
  'campaigns', coalesce((
    select jsonb_agg(to_jsonb(c) order by c.created_at desc, c.id desc)
    from campaign_rows c
  ), '[]'::jsonb),
  'totals', jsonb_build_object(
    'recipients', t.recipients,
    'sent', t.sent,
    'delivered', t.delivered,
    'read', t.read,
    'failed', t.failed
  ),
  'totalCampaigns', t.total_campaigns,
  'partial', t.total_campaigns > (select count(*) from campaign_rows),
  'reportLimit', 250,
  'summaryScope', 'all'
)
from totals t;
$$;

create or replace function public.get_contact_tags()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
select coalesce(
  jsonb_agg(tag order by lower(tag)),
  '[]'::jsonb
)
from (
  select min(btrim(value)) as tag
  from public.contacts c
  cross join lateral unnest(c.tags) as tag(value)
  where nullif(btrim(value), '') is not null
  group by lower(btrim(value))
) distinct_tags;
$$;

revoke all on function public.get_dashboard_overview() from public, anon, authenticated;
grant execute on function public.get_dashboard_overview() to service_role;
revoke all on function public.get_campaign_report() from public, anon, authenticated;
grant execute on function public.get_campaign_report() to service_role;
revoke all on function public.get_contact_tags() from public, anon, authenticated;
grant execute on function public.get_contact_tags() to service_role;
revoke all on function public.refresh_campaign_stats(uuid) from public, anon, authenticated;
grant execute on function public.refresh_campaign_stats(uuid) to service_role;
