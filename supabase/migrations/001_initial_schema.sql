-- Broadcast Desk — single-company WhatsApp marketing manager
-- Run this file in Supabase SQL Editor before starting the app.

create extension if not exists pgcrypto;

create table if not exists public.contacts (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'Unknown contact',
  phone text not null unique,
  email text,
  tags text[] not null default '{}',
  opted_in boolean not null default false,
  opt_in_source text,
  opted_in_at timestamptz,
  unsubscribed_at timestamptz,
  custom_fields jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.templates (
  id uuid primary key default gen_random_uuid(),
  meta_id text not null unique,
  name text not null,
  language text not null,
  category text not null default 'UTILITY',
  status text not null default 'PENDING',
  components jsonb not null default '[]',
  synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique(name, language)
);

create table if not exists public.campaigns (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  template_id uuid references public.templates(id) on delete set null,
  template_name text not null,
  template_language text not null,
  variable_mapping jsonb not null default '[]',
  audience jsonb not null default '{"type":"all_opted_in"}',
  status text not null default 'draft' check (status in ('draft','queued','running','completed','failed','cancelled')),
  total_recipients integer not null default 0,
  sent_count integer not null default 0,
  delivered_count integer not null default 0,
  read_count integer not null default 0,
  failed_count integer not null default 0,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz
);

create table if not exists public.campaign_recipients (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete restrict,
  phone text not null,
  status text not null default 'queued' check (status in ('queued','processing','sent','delivered','read','failed','cancelled')),
  wamid text unique,
  attempt_count integer not null default 0,
  error_message text,
  retry_after timestamptz,
  processing_started_at timestamptz,
  queued_at timestamptz not null default now(),
  sent_at timestamptz,
  delivered_at timestamptz,
  read_at timestamptz,
  failed_at timestamptz,
  unique(campaign_id, contact_id)
);

create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid not null unique references public.contacts(id) on delete cascade,
  unread_count integer not null default 0,
  last_message_at timestamptz,
  last_message_preview text,
  updated_at timestamptz not null default now()
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid references public.conversations(id) on delete set null,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  campaign_id uuid references public.campaigns(id) on delete set null,
  recipient_id uuid references public.campaign_recipients(id) on delete set null,
  wamid text unique,
  direction text not null check (direction in ('inbound','outbound')),
  message_type text not null default 'text',
  body text not null default '',
  status text not null default 'received',
  error_message text,
  metadata jsonb not null default '{}',
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  delivered_at timestamptz,
  read_at timestamptz
);

create table if not exists public.message_events (
  id uuid primary key default gen_random_uuid(),
  wamid text not null,
  status text not null,
  payload jsonb not null default '{}',
  received_at timestamptz not null default now()
);

create index if not exists contacts_phone_idx on public.contacts(phone);
create index if not exists contacts_opted_in_idx on public.contacts(opted_in) where opted_in = true;
create index if not exists campaigns_created_at_idx on public.campaigns(created_at desc);
create index if not exists campaign_recipients_queue_idx on public.campaign_recipients(status, queued_at) where status = 'queued';
create index if not exists campaign_recipients_campaign_idx on public.campaign_recipients(campaign_id, status);
create index if not exists messages_conversation_created_idx on public.messages(conversation_id, created_at desc);
create index if not exists messages_wamid_idx on public.messages(wamid);
create index if not exists conversations_last_message_idx on public.conversations(last_message_at desc nulls last);

-- The worker claims rows atomically; SKIP LOCKED prevents two worker processes
-- from processing the same recipient.
create or replace function public.claim_campaign_recipients(p_limit integer default 5)
returns setof public.campaign_recipients
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Recover work abandoned by a worker that crashed or was terminated.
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
    set status = 'processing', attempt_count = cr.attempt_count + 1, retry_after = null, processing_started_at = now()
    from picked
    where cr.id = picked.id
    returning cr.*
  )
  select * from updated;
end;
$$;

create or replace function public.refresh_campaign_stats(p_campaign_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  remaining_count integer;
begin
  update public.campaigns c
  set
    sent_count = (select count(*) from public.campaign_recipients r where r.campaign_id = p_campaign_id and r.status in ('sent','delivered','read')),
    delivered_count = (select count(*) from public.campaign_recipients r where r.campaign_id = p_campaign_id and r.status in ('delivered','read')),
    read_count = (select count(*) from public.campaign_recipients r where r.campaign_id = p_campaign_id and r.status = 'read'),
    failed_count = (select count(*) from public.campaign_recipients r where r.campaign_id = p_campaign_id and r.status = 'failed')
  where c.id = p_campaign_id;

  select count(*) into remaining_count
  from public.campaign_recipients
  where campaign_id = p_campaign_id and status in ('queued','processing');

  if remaining_count = 0 then
    update public.campaigns
    set status = case when (select count(*) from public.campaign_recipients r where r.campaign_id = p_campaign_id and r.status = 'failed') = total_recipients and total_recipients > 0 then 'failed' else 'completed' end,
        completed_at = coalesce(completed_at, now())
    where id = p_campaign_id and status not in ('cancelled','draft');
  else
    update public.campaigns
    set status = 'running', started_at = coalesce(started_at, now())
    where id = p_campaign_id and status = 'queued';
  end if;
end;
$$;

-- The app uses server-side service-role access after verifying the admin session.
-- These policies keep direct browser access authenticated-only if enabled later.
alter table public.contacts enable row level security;
alter table public.templates enable row level security;
alter table public.campaigns enable row level security;
alter table public.campaign_recipients enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;
alter table public.message_events enable row level security;

do $$
declare t text;
begin
  foreach t in array array['contacts','templates','campaigns','campaign_recipients','conversations','messages','message_events'] loop
    execute format('drop policy if exists %I on public.%I', 'authenticated can read ' || t, t);
    execute format('create policy %I on public.%I for select to authenticated using (true)', 'authenticated can read ' || t, t);
  end loop;
end $$;

-- Restrict RPC access to the service role; API routes and the worker call it server-side.
revoke all on function public.claim_campaign_recipients(integer) from public, anon, authenticated;
grant execute on function public.claim_campaign_recipients(integer) to service_role;
revoke all on function public.refresh_campaign_stats(uuid) from public, anon, authenticated;
grant execute on function public.refresh_campaign_stats(uuid) to service_role;
