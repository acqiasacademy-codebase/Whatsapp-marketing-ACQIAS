-- Private campaign media storage for files uploaded from the dashboard.
-- Supabase Storage remains the system of record; Meta media IDs are cached on campaigns.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'campaign-media',
  'campaign-media',
  false,
  104857600,
  array['image/jpeg', 'image/png', 'video/mp4', 'application/pdf']::text[]
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

alter table public.campaigns
  add column if not exists header_media_path text,
  add column if not exists header_media_file_name text,
  add column if not exists header_media_mime_type text,
  add column if not exists header_media_meta_id text,
  add column if not exists header_media_meta_id_created_at timestamptz;

comment on column public.campaigns.header_media_path is 'Private object path in the Supabase campaign-media bucket.';
comment on column public.campaigns.header_media_meta_id is 'WhatsApp Cloud API media ID cached for this campaign; refreshed before its 30-day expiry.';
