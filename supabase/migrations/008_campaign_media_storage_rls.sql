-- Allow signed-in Broadcast Desk users to upload campaign media only into
-- their own UUID-prefixed folder. The bucket remains private; the worker uses
-- the service-role key for private downloads when sending campaigns.
-- No anonymous uploads or browser-side reads/deletes are allowed.

drop policy if exists "Authenticated users can upload campaign media to own folder" on storage.objects;

create policy "Authenticated users can upload campaign media to own folder"
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'campaign-media'
  and (storage.foldername(name))[1] = (select auth.uid()::text)
);
