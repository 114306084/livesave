begin;

alter table public.cards add column human_reviewed_at timestamptz;

create function public.record_human_review() returns trigger
language plpgsql set search_path = '' as $$
begin
  if auth.uid() = new.user_id and new.state = 'confirmed' then
    new.human_reviewed_at := now();
  end if;
  return new;
end;
$$;
revoke all on function public.record_human_review() from public, anon, authenticated;
create trigger record_human_review before update of state, title, summary, extracted_fields, category_id on public.cards
for each row execute function public.record_human_review();

create function public.complete_analysis_for_review(job_id uuid, token uuid, output jsonb, reasons text[])
returns uuid language plpgsql set search_path = '' as $$
declare
  card_id uuid;
begin
  -- This workflow never publishes an unverified extraction, even if a caller omits all reasons.
  card_id := public.complete_analysis_with_organization(job_id, token, output,
    case when cardinality(array_remove(reasons, 'source_unverified')) > 0
      then array_remove(reasons, 'source_unverified') else array['category_unclear']::text[] end);
  if card_id is not null then
    update public.cards set review_reasons = array_append(
      coalesce(array_remove(reasons, 'source_unverified'), '{}'::text[]), 'source_unverified')
    where id = card_id;
  end if;
  return card_id;
end;
$$;
revoke all on function public.complete_analysis_for_review(uuid, uuid, jsonb, text[]) from public, anon, authenticated;
grant execute on function public.complete_analysis_for_review(uuid, uuid, jsonb, text[]) to service_role;

alter table public.analysis_jobs add column original_filename text
  check (char_length(original_filename) between 1 and 255);

create function public.create_named_import(p_user uuid, p_count integer, p_names text[])
returns jsonb language plpgsql set search_path = '' as $$
declare
  batch jsonb;
begin
  if cardinality(p_names) is distinct from p_count then raise exception 'invalid import names'; end if;
  batch := public.create_import_batch(p_user, p_count);
  update public.analysis_jobs job set original_filename = names.value
  from unnest(p_names) with ordinality names(value, position)
  where job.user_id = p_user and job.batch_id = (batch->>'batchId')::uuid
    and job.item_index = names.position - 1;
  return batch;
end;
$$;
revoke all on function public.create_named_import(uuid, integer, text[]) from public, anon, authenticated;
grant execute on function public.create_named_import(uuid, integer, text[]) to service_role;

create function public.read_import_details(p_user uuid, p_batch uuid)
returns table (
  sealed boolean, item_index integer, job_id uuid, job_state text, job_error text,
  image_id uuid, canonical_id uuid, canonical_state text, canonical_error text, draft_id uuid,
  organization_outcome text, organization_category text, card_state text,
  created_at timestamptz, original_filename text, review_reasons text[]
)
language sql stable set search_path = '' as $$
  select progress.*, batch.created_at, item.original_filename, card.review_reasons
  from public.read_import_batch(p_user, p_batch) progress
  join public.import_batches batch on batch.user_id = p_user and batch.id = p_batch
  join public.analysis_jobs item on item.user_id = p_user and item.id = progress.job_id
  left join public.cards card on card.user_id = p_user and card.id = progress.draft_id
  order by progress.item_index;
$$;
revoke all on function public.read_import_details(uuid, uuid) from public, anon, authenticated;
grant execute on function public.read_import_details(uuid, uuid) to service_role;

commit;
