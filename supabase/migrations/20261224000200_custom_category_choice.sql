begin;

-- A category the person created. The model still picks the preset that fits the fields best.
-- Deleting the category before the analysis ends falls back to that preset.
alter table public.analysis_jobs add column chosen_category_id uuid,
  add constraint analysis_jobs_chosen_category_fkey foreign key (user_id, chosen_category_id)
    references public.categories (user_id, id) on delete set null (chosen_category_id);
create index analysis_jobs_chosen_category on public.analysis_jobs (user_id, chosen_category_id)
  where chosen_category_id is not null;

-- Each entry is a preset key, the ID of a custom category, or null.
create or replace function public.create_sorted_import(p_user uuid, p_count integer, p_names text[], p_categories text[])
returns jsonb language plpgsql set search_path = '' as $$
declare
  batch jsonb;
  uuid_pattern constant text := '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$';
begin
  if cardinality(p_categories) is distinct from p_count then raise exception 'invalid import categories'; end if;
  batch := public.create_named_import(p_user, p_count, p_names);
  update public.analysis_jobs job set
    chosen_category = case when categories.value !~ uuid_pattern then categories.value end,
    chosen_category_id = case when categories.value ~ uuid_pattern then categories.value::uuid end
  from unnest(p_categories) with ordinality categories(value, position)
  where job.user_id = p_user and job.batch_id = (batch->>'batchId')::uuid
    and job.item_index = categories.position - 1;
  return batch;
end;
$$;

create or replace function public.complete_analysis_with_draft(job_id uuid, token uuid, output jsonb)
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
  values (job.user_id, job.id, coalesce(job.chosen_category_id, category), btrim(output->>'title'), output->>'summary',
    output #> '{extraction,fields}')
  returning id into draft;
  insert into public.card_images (user_id, card_id, image_id) values (job.user_id, draft, job.image_id);
  return draft;
end;
$$;

-- The import list must not name the preset when the card is in a custom category.
create or replace function public.read_import_batch(p_user uuid, p_batch uuid)
returns table (
  sealed boolean, item_index integer, job_id uuid, job_state text, job_error text,
  image_id uuid, canonical_id uuid, canonical_state text, canonical_error text, draft_id uuid,
  organization_outcome text, organization_category text, card_state text
)
language sql stable set search_path = ''
as $$
  select legacy.*, job.organization_outcome,
    case when job.chosen_category_id is null then job.organization_category end, card.state
  from public.read_import_batch_legacy(p_user, p_batch) legacy
  left join public.analysis_jobs job on job.id = legacy.canonical_id and job.user_id = p_user
  left join public.cards card on card.id = legacy.draft_id and card.user_id = p_user
    and card.merged_into_id is null and not card.merged_archive
  order by legacy.item_index;
$$;

commit;
