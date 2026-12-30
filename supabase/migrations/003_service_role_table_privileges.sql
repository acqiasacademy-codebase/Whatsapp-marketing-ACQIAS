-- Grant the server-side service_role the PostgreSQL privileges required by
-- the app's authenticated API routes. BYPASSRLS does not itself grant table
-- privileges; without these grants, Meta template sync/upserts can fail with
-- SQLSTATE 42501 (permission denied).
grant usage on schema public to service_role;
grant all privileges on all tables in schema public to service_role;
grant all privileges on all sequences in schema public to service_role;

-- Keep future tables/sequences created by the postgres role usable by the
-- service-role client as well.
alter default privileges for role postgres in schema public
  grant all privileges on tables to service_role;
alter default privileges for role postgres in schema public
  grant all privileges on sequences to service_role;
