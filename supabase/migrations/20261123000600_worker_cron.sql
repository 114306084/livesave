begin;

create schema if not exists livesave_private;
revoke all on schema livesave_private from public, anon, authenticated;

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
  if pg_catalog.to_regclass('vault.decrypted_secrets') is null
     or pg_catalog.to_regnamespace('net') is null then return null; end if;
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
