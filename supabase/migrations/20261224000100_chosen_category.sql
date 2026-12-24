begin;

-- The category a person picked before uploading. The worker must keep it.
alter table public.analysis_jobs add column chosen_category text
  check (chosen_category in ('class_notes', 'food', 'travel', 'lodging', 'event', 'shopping', 'other'));

create function public.create_sorted_import(p_user uuid, p_count integer, p_names text[], p_categories text[])
returns jsonb language plpgsql set search_path = '' as $$
declare
  batch jsonb;
begin
  if cardinality(p_categories) is distinct from p_count then raise exception 'invalid import categories'; end if;
  batch := public.create_named_import(p_user, p_count, p_names);
  update public.analysis_jobs job set chosen_category = categories.value
  from unnest(p_categories) with ordinality categories(value, position)
  where job.user_id = p_user and job.batch_id = (batch->>'batchId')::uuid
    and job.item_index = categories.position - 1;
  return batch;
end;
$$;
revoke all on function public.create_sorted_import(uuid, integer, text[], text[]) from public, anon, authenticated;
grant execute on function public.create_sorted_import(uuid, integer, text[], text[]) to service_role;

commit;
