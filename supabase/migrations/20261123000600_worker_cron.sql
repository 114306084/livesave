begin;

create schema if not exists livesave_private;
revoke all on schema livesave_private from public, anon, authenticated;

-- pg_net stores headers until dispatch. Refuse to queue bearer credentials
-- if an application role can read either secret source.
create function livesave_private.worker_secret_storage_is_private()
returns boolean language sql stable set search_path = ''
as $$
  select coalesce(to_regclass('vault.decrypted_secrets') is not null
    and to_regclass('net.http_request_queue') is not null
    and not exists (
      select 1 from pg_roles
      where rolname in ('anon', 'authenticated', 'authenticator', 'service_role')
        and (
          (has_schema_privilege(oid, to_regnamespace('vault'), 'USAGE')
           and has_any_column_privilege(oid, to_regclass('vault.decrypted_secrets'), 'SELECT'))
          or (has_schema_privilege(oid, to_regnamespace('net'), 'USAGE')
           and has_any_column_privilege(oid, to_regclass('net.http_request_queue'), 'SELECT,UPDATE'))
        )
    ), false);
$$;
revoke all on function livesave_private.worker_secret_storage_is_private() from public, anon, authenticated, service_role;

create function livesave_private.dispatch_analysis_tick()
returns bigint
language plpgsql
set search_path = ''
as $$
declare
  endpoint text;
  bearer text;
  free_confirmed text;
begin
  if not pg_catalog.pg_try_advisory_xact_lock(594832, 1) then return null; end if;
  if not livesave_private.worker_secret_storage_is_private() then return null; end if;
  if not exists (select 1 from public.analysis_dispatch where singleton and next_request_at <= now())
     or exists (select 1 from public.analysis_jobs where state = 'running' and lease_expires_at > now())
     or not exists (
       select 1 from public.analysis_jobs
       where (state in ('queued', 'retry_wait') and next_attempt_at <= now() and attempts < 3)
          or (state = 'running' and lease_expires_at <= now())
     ) then return null; end if;

  select max(decrypted_secret) filter (where name = 'livesave_worker_url'),
         max(decrypted_secret) filter (where name = 'livesave_worker_secret'),
         max(decrypted_secret) filter (where name = 'livesave_worker_free_confirmed')
    into endpoint, bearer, free_confirmed
    from vault.decrypted_secrets
    where name in ('livesave_worker_url', 'livesave_worker_secret', 'livesave_worker_free_confirmed');

  if free_confirmed is distinct from 'true'
     or endpoint is null or endpoint !~ '^https://[A-Za-z0-9][A-Za-z0-9.-]*/api/worker/analysis$'
     or bearer is null or char_length(bearer) not between 32 and 256 or bearer !~ '^[A-Za-z0-9_-]+$' then return null; end if;

  return net.http_post(
    url := endpoint,
    headers := jsonb_build_object('Authorization', 'Bearer ' || bearer, 'Content-Type', 'application/json'),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000
  );
end;
$$;
revoke all on function livesave_private.dispatch_analysis_tick() from public, anon, authenticated, service_role;

commit;
