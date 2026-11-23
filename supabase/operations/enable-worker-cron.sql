-- Run only as the hosted database owner after verifying Free plans and setting Vault entries.
-- Applying migrations alone never creates a schedule or sends a request.
begin;
create extension if not exists pg_cron;
create extension if not exists pg_net;
create extension if not exists pgcrypto;
create extension if not exists supabase_vault with schema vault;

do $$
begin
  if not livesave_private.worker_vault_is_private() then
    raise exception 'Restrict app-role SELECT on Vault before enabling LiveSave Cron before enabling LiveSave Cron';
  end if;
  if not exists (
    select 1 from vault.decrypted_secrets
    where name = 'livesave_worker_free_confirmed' and decrypted_secret = 'true'
  ) or not exists (
    select 1 from vault.decrypted_secrets where name = 'livesave_worker_url'
    and decrypted_secret ~ '^https://[A-Za-z0-9][A-Za-z0-9.-]*/api/worker/analysis$'
  ) or not exists (
    select 1 from vault.decrypted_secrets where name = 'livesave_worker_secret'
    and char_length(decrypted_secret) between 32 and 256 and decrypted_secret ~ '^[A-Za-z0-9_-]+$'
  ) then
    raise exception 'LiveSave worker Vault configuration is missing or invalid';
  end if;
end $$;

select cron.schedule('livesave-analysis', '* * * * *', 'select livesave_private.dispatch_analysis_tick()');
commit;
