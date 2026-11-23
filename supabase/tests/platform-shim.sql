-- Local PGlite supplies PostgreSQL. These definitions stand in for Supabase-managed objects.
create role anon;
create role authenticated;
create role service_role bypassrls;
create schema auth;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as
$$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth to authenticated;
create schema storage;
create table storage.buckets (
  id text primary key, name text, public boolean, file_size_limit integer, allowed_mime_types text[]
);
create table storage.objects (bucket_id text references storage.buckets, name text);
create function storage.foldername(path text) returns text[] language sql immutable as
$$ select (string_to_array(path, '/'))[1:array_length(string_to_array(path, '/'), 1)-1] $$;
alter table storage.objects enable row level security;
grant usage on schema storage to authenticated;
grant select, insert on storage.objects to authenticated;
