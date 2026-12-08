-- Recover recipients stranded in processing if the worker exits unexpectedly.
-- Safe to run after 001_initial_schema.sql on an existing project.
alter table public.campaign_recipients
  add column if not exists processing_started_at timestamptz;

create or replace function public.claim_campaign_recipients(p_limit integer default 5)
returns setof public.campaign_recipients
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.campaign_recipients
  set status = 'queued', processing_started_at = null, retry_after = null,
      error_message = coalesce(error_message || ' | ', '') || 'Recovered after worker timeout.'
  where status = 'processing'
    and (processing_started_at is null or processing_started_at < now() - interval '30 minutes');

  return query
  with picked as (
    select cr.id
    from public.campaign_recipients cr
    join public.campaigns c on c.id = cr.campaign_id
    where cr.status = 'queued'
      and (cr.retry_after is null or cr.retry_after <= now())
      and c.status in ('queued', 'running')
    order by cr.queued_at asc
    for update of cr skip locked
    limit greatest(1, least(p_limit, 25))
  ), updated as (
    update public.campaign_recipients cr
    set status = 'processing', attempt_count = cr.attempt_count + 1,
        retry_after = null, processing_started_at = now()
    from picked
    where cr.id = picked.id
    returning cr.*
  )
  select * from updated;
end;
$$;

revoke all on function public.claim_campaign_recipients(integer) from public, anon, authenticated;
grant execute on function public.claim_campaign_recipients(integer) to service_role;
