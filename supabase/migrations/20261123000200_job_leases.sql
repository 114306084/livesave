begin;

create function public.claim_analysis_jobs(batch_limit integer default 3)
returns setof public.analysis_jobs
language plpgsql set search_path = ''
as $$
begin
  with expired as (
    select id from public.analysis_jobs
    where state = 'running' and lease_expires_at <= clock_timestamp()
    order by lease_expires_at limit 50 for update skip locked
  )
  update public.analysis_jobs as job
  set state = case when attempts < 3 then 'retry_wait' else 'failed' end,
      error_code = 'worker_interrupted',
      next_attempt_at = clock_timestamp() + make_interval(secs => case when attempts = 1 then 30 else 120 end),
      lease_token = null, lease_expires_at = null
  from expired where job.id = expired.id;

  return query
  with eligible as (
    select id from public.analysis_jobs
    where state in ('queued', 'retry_wait') and next_attempt_at <= clock_timestamp() and attempts < 3
    order by next_attempt_at, created_at, id
    limit least(10, greatest(1, coalesce(batch_limit, 3))) for update skip locked
  )
  update public.analysis_jobs as job
  set state = 'running', attempts = attempts + 1, error_code = null,
      lease_token = gen_random_uuid(), lease_expires_at = clock_timestamp() + interval '90 seconds'
  from eligible where job.id = eligible.id returning job.*;
end;
$$;

create function public.finish_analysis_job(
  job_id uuid, token uuid, output jsonb, failure_code text
) returns boolean
language plpgsql set search_path = ''
as $$
declare updated_rows integer;
begin
  if (output is null) = (failure_code is null) or
     (output is not null and jsonb_typeof(output) <> 'object') or
     (failure_code is not null and failure_code not in (
       'image_unavailable', 'provider_timeout', 'provider_rate_limited', 'provider_unavailable',
       'provider_refusal', 'invalid_ai_output'
     )) then
    raise exception 'invalid job completion';
  end if;

  update public.analysis_jobs
  set state = case
        when output is not null then 'succeeded'
        when attempts < 3 and failure_code in ('provider_timeout', 'provider_rate_limited', 'provider_unavailable')
          then 'retry_wait'
        else 'failed'
      end,
      next_attempt_at = clock_timestamp() + make_interval(secs => case when attempts = 1 then 30 else 120 end),
      lease_token = null, lease_expires_at = null, error_code = failure_code, result = output
  where id = job_id and state = 'running' and lease_token = token and lease_expires_at > clock_timestamp();
  get diagnostics updated_rows = row_count;
  return updated_rows = 1;
end;
$$;

revoke all on function public.claim_analysis_jobs(integer) from public, anon, authenticated;
revoke all on function public.finish_analysis_job(uuid, uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.claim_analysis_jobs(integer) to service_role;
grant execute on function public.finish_analysis_job(uuid, uuid, jsonb, text) to service_role;

commit;
