-- Campaigns can send approved templates with IMAGE, VIDEO or DOCUMENT headers.
-- The media URL is stored per campaign and reused for each recipient.
alter table public.campaigns
  add column if not exists header_media_url text;

