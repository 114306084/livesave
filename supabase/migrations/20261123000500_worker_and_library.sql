begin;

create table public.analysis_dispatch (
  singleton boolean primary key default true check (singleton),
  next_request_at timestamptz not null default now()
);
insert into public.analysis_dispatch default values;
alter table public.analysis_dispatch enable row level security;
revoke all on public.analysis_dispatch from public, anon, authenticated;
grant select, update on public.analysis_dispatch to service_role;

create function public.claim_next_analysis(minimum_interval integer)
returns setof public.analysis_jobs
language plpgsql set search_path = ''
as $$
declare
  dispatch_at timestamptz;
  claimed public.analysis_jobs;
begin
  select next_request_at into dispatch_at from public.analysis_dispatch where singleton for update;
  if dispatch_at > clock_timestamp() or exists (
    select 1 from public.analysis_jobs
    where state = 'running' and lease_expires_at > clock_timestamp()
  ) then
    return;
  end if;

  select * into claimed from public.claim_analysis_jobs(1);
  if claimed.id is null then return; end if;

  update public.analysis_dispatch
  set next_request_at = clock_timestamp() + make_interval(secs => greatest(10, coalesce(minimum_interval, 15)))
  where singleton;
  return next claimed;
end;
$$;

create function public.defer_analysis_for_quota(job_id uuid, token uuid, delay_seconds integer)
returns boolean
language plpgsql set search_path = ''
as $$
declare
  deadline timestamptz := clock_timestamp() + make_interval(secs => least(86400, greatest(60, coalesce(delay_seconds, 60))));
  changed integer;
begin
  -- Acquire locks in the same order as the dispatcher.
  perform 1 from public.analysis_dispatch where singleton for update;
  update public.analysis_jobs
  set state = 'retry_wait', error_code = 'provider_rate_limited', attempts = greatest(0, attempts - 1),
      lease_token = null, lease_expires_at = null, next_attempt_at = deadline
  where id = job_id and state = 'running' and lease_token = token and lease_expires_at > clock_timestamp();
  get diagnostics changed = row_count;
  if changed = 0 then return false; end if;

  update public.analysis_dispatch set next_request_at = greatest(next_request_at, deadline) where singleton;
  return true;
end;
$$;

create function public.complete_analysis_with_draft(job_id uuid, token uuid, output jsonb)
returns uuid
language plpgsql set search_path = ''
as $$
declare
  job public.analysis_jobs;
  category uuid;
  draft uuid;
begin
  if not public.finish_analysis_job(job_id, token, output, null) then return null; end if;
  select * into strict job from public.analysis_jobs where id = job_id;
  select id into strict category from public.categories
  where user_id = job.user_id and preset_key = output #>> '{extraction,category}';

  insert into public.cards (user_id, origin_job_id, category_id, title, summary, extracted_fields)
  values (job.user_id, job.id, category, btrim(output->>'title'), output->>'summary', output #> '{extraction,fields}')
  returning id into draft;
  insert into public.card_images (user_id, card_id, image_id) values (job.user_id, draft, job.image_id);
  return draft;
end;
$$;

create function public.retry_import_analysis(p_user uuid, p_batch uuid, p_index integer)
returns text
language plpgsql set search_path = ''
as $$
declare
  item public.analysis_jobs;
  canonical public.analysis_jobs;
begin
  perform 1 from public.import_batches where user_id = p_user and id = p_batch for update;
  if not found then return 'not_found'; end if;

  select * into item from public.analysis_jobs
  where user_id = p_user and batch_id = p_batch and item_index = p_index;
  if not found then return 'not_found'; end if;
  if item.image_id is null then return 'invalid_request'; end if;

  perform 1 from public.images where user_id = p_user and id = item.image_id for no key update;
  if not found then return 'not_found'; end if;

  select * into canonical from public.analysis_jobs
  where user_id = p_user and image_id = item.image_id
    and state in ('failed', 'queued', 'running', 'retry_wait', 'succeeded')
    and (id = item.id or item.state = 'duplicate')
  order by (state <> 'failed') desc, created_at desc, id desc limit 1 for update;
  if not found then return 'invalid_request'; end if;
  if canonical.state in ('queued', 'running', 'retry_wait') then return null; end if;
  if canonical.state <> 'failed' then return 'invalid_request'; end if;

  if exists (select 1 from public.analysis_jobs
    where user_id = p_user and image_id = item.image_id
      and state in ('queued', 'running', 'retry_wait', 'succeeded')) then
    update public.analysis_jobs set state = 'duplicate', error_code = null where id = canonical.id;
    return null;
  end if;

  update public.analysis_jobs
  set state = 'queued', attempts = 0, error_code = null, next_attempt_at = clock_timestamp()
  where id = canonical.id;
  return null;
end;
$$;

revoke all on function public.claim_next_analysis(integer), public.defer_analysis_for_quota(uuid, uuid, integer),
  public.complete_analysis_with_draft(uuid, uuid, jsonb), public.retry_import_analysis(uuid, uuid, integer)
  from public, anon, authenticated;
grant execute on function public.claim_next_analysis(integer), public.defer_analysis_for_quota(uuid, uuid, integer),
  public.complete_analysis_with_draft(uuid, uuid, jsonb), public.retry_import_analysis(uuid, uuid, integer)
  to service_role;

alter table public.cards add column search_text text generated always as
  (title || ' ' || summary || ' ' || extracted_fields::text) stored;

commit;
