begin;

create function public.create_import_batch(p_user uuid, p_count integer)
returns jsonb
language plpgsql set search_path = ''
as $$
declare
  v_batch uuid;
  v_items jsonb;
begin
  insert into public.import_batches (user_id, expected_count)
    values (p_user, p_count) returning id into v_batch;

  with created as (
    insert into public.analysis_jobs (user_id, batch_id, item_index)
      select p_user, v_batch, item_index from generate_series(0, p_count - 1) as item_index
      returning id, item_index
  )
  select jsonb_agg(jsonb_build_object('index', item_index, 'jobId', id) order by item_index)
    into v_items from created;
  return jsonb_build_object('batchId', v_batch, 'items', v_items);
end;
$$;

create function public.read_import_batch(p_user uuid, p_batch uuid)
returns table (
  sealed boolean, item_index integer, job_id uuid, job_state text, job_error text,
  image_id uuid, canonical_id uuid, canonical_state text, canonical_error text, draft_id uuid
)
language sql stable set search_path = ''
as $$
  select batch.sealed_at is not null, job.item_index, job.id, job.state, job.error_code, job.image_id,
         canonical.id, canonical.state, canonical.error_code, card.id
  from public.import_batches as batch
  join public.analysis_jobs as job on job.user_id = batch.user_id and job.batch_id = batch.id
  left join lateral (
    select other.id, other.state, other.error_code
    from public.analysis_jobs as other
    where other.user_id = p_user and other.image_id = job.image_id
      and other.state in ('queued', 'running', 'retry_wait', 'succeeded', 'failed')
      and (job.state = 'duplicate' or other.id = job.id)
    order by (other.state <> 'failed') desc, other.created_at desc, other.id desc
    limit 1
  ) as canonical on true
  left join public.cards as card on card.user_id = p_user and card.origin_job_id = canonical.id
  where batch.user_id = p_user and batch.id = p_batch
  order by job.item_index;
$$;

create function public.transition_import_item(
  p_user uuid, p_batch uuid, p_index integer, p_action text,
  p_sha256 text default null, p_mime_type text default null, p_byte_size integer default null
)
returns jsonb
language plpgsql set search_path = ''
as $$
declare
  v_batch public.import_batches;
  v_job public.analysis_jobs;
  v_image uuid;
  v_error text;
  v_state text;
begin
  if p_action is null or p_action not in ('prepare', 'complete', 'invalid_image', 'abandon') then
    raise exception 'invalid import transition';
  end if;

  select * into v_batch from public.import_batches
    where user_id = p_user and id = p_batch for update;
  if not found then
    return jsonb_build_object('error', 'not_found');
  end if;

  select * into v_job from public.analysis_jobs
    where user_id = p_user and batch_id = p_batch and item_index = p_index for update;
  if not found then
    return jsonb_build_object('error', 'not_found');
  end if;

  if p_action = 'prepare' then
    if v_batch.sealed_at is not null then
      return jsonb_build_object('error', 'batch_sealed');
    end if;
    if v_job.state <> 'awaiting_upload' then
      return jsonb_build_object('error', 'invalid_request');
    end if;
    update public.analysis_jobs set upload_requested_at = coalesce(upload_requested_at, now())
      where id = v_job.id;
    return jsonb_build_object('jobId', v_job.id);
  end if;

  -- Terminal items replay their current state. This also prevents an abandon or
  -- late upload from modifying a sealed batch or a previously confirmed item.
  if v_job.state = 'awaiting_upload' then
    if v_batch.sealed_at is not null then
      return jsonb_build_object('error', 'batch_sealed');
    end if;
    if p_action = 'abandon' or p_action = 'invalid_image' then
      v_error := case p_action when 'abandon' then 'upload_failed' else 'invalid_image' end;
      update public.analysis_jobs set state = 'failed', error_code = v_error where id = v_job.id;
    else
      if v_job.upload_requested_at is null then
        return jsonb_build_object('error', 'upload_missing');
      end if;

      -- Each request promotes to a path unique to its job. Rows are published
      -- here only after Storage confirmed that the candidate object is readable.
      insert into public.images (id, user_id, sha256, mime_type, byte_size)
        values (v_job.id, p_user, p_sha256, p_mime_type, p_byte_size)
        on conflict (user_id, sha256) do nothing;
      select id into strict v_image from public.images
        where user_id = p_user and sha256 = p_sha256 for update;

      -- Locking the canonical image serializes simultaneous same-hash imports
      -- across batches and allows a new item to retry a previous terminal failure.
      v_state := 'queued';
      if exists (
        select 1 from public.analysis_jobs
        where user_id = p_user and image_id = v_image
          and state in ('queued', 'running', 'retry_wait', 'succeeded')
      ) then
        v_state := 'duplicate';
      end if;

      update public.analysis_jobs
        set image_id = v_image, state = v_state, storage_verified_at = now()
        where id = v_job.id;
    end if;
  end if;

  select image_id into v_image from public.analysis_jobs where id = v_job.id;
  return jsonb_build_object('jobId', v_job.id, 'imageId', v_image);
end;
$$;

create function public.seal_import_batch(p_user uuid, p_batch uuid)
returns text
language plpgsql set search_path = ''
as $$
declare
  v_batch public.import_batches;
  v_count integer;
  v_pending boolean;
begin
  select * into v_batch from public.import_batches
    where user_id = p_user and id = p_batch for update;
  if not found then
    return 'not_found';
  end if;
  if v_batch.sealed_at is not null then
    return null;
  end if;

  select count(*), coalesce(bool_or(state = 'awaiting_upload'), false)
    into v_count, v_pending from public.analysis_jobs
    where user_id = p_user and batch_id = p_batch;
  if v_pending or v_count <> v_batch.expected_count then
    return 'uploads_pending';
  end if;

  update public.import_batches set sealed_at = now() where id = p_batch;
  return null;
end;
$$;

revoke all on function public.create_import_batch(uuid, integer) from public, anon, authenticated;
revoke all on function public.read_import_batch(uuid, uuid) from public, anon, authenticated;
revoke all on function public.transition_import_item(uuid, uuid, integer, text, text, text, integer)
  from public, anon, authenticated;
revoke all on function public.seal_import_batch(uuid, uuid) from public, anon, authenticated;
grant execute on function public.create_import_batch(uuid, integer) to service_role;
grant execute on function public.read_import_batch(uuid, uuid) to service_role;
grant execute on function public.transition_import_item(uuid, uuid, integer, text, text, text, integer)
  to service_role;
grant execute on function public.seal_import_batch(uuid, uuid) to service_role;

commit;
