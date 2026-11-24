begin;

alter table public.cards
  add column archive_method text check (archive_method in ('automatic', 'manual')),
  add column archived_at timestamptz,
  add column review_reasons text[] not null default '{}',
  add constraint cards_archive_audit check ((archive_method is null) = (archived_at is null));

alter table public.analysis_jobs
  add column organization_outcome text check (organization_outcome in ('automatic', 'review')),
  add column organization_category text;

create function public.record_manual_archive() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if old.state = 'draft' and new.state = 'confirmed' and old.archive_method is null and new.archive_method is null then
    new.archive_method := 'manual';
    new.archived_at := now();
  end if;
  return new;
end;
$$;
revoke all on function public.record_manual_archive() from public, anon, authenticated;
create trigger record_manual_archive before update of state on public.cards
for each row execute function public.record_manual_archive();

create function public.complete_analysis_with_organization(job_id uuid, token uuid, output jsonb, reasons text[])
returns uuid language plpgsql set search_path = ''
as $$
declare
  card_id uuid;
  automatic boolean;
begin
  if reasons is null or array_position(reasons, null) is not null or not reasons <@
    array['category_unclear', 'identity_missing', 'important_field_unclear', 'conflicting_dates']::text[] then
    raise exception 'invalid organization reasons';
  end if;
  card_id := public.complete_analysis_with_draft(job_id, token, output);
  if card_id is null then return null; end if;
  automatic := cardinality(reasons) = 0;
  update public.cards set review_reasons = reasons,
    state = case when automatic then 'confirmed' else 'draft' end,
    archive_method = case when automatic then 'automatic' end,
    archived_at = case when automatic then now() end
  where id = card_id;
  update public.analysis_jobs set organization_outcome = case when automatic then 'automatic' else 'review' end,
    organization_category = output #>> '{extraction,category}' where id = job_id;
  return card_id;
end;
$$;
revoke all on function public.complete_analysis_with_organization(uuid, uuid, jsonb, text[]) from public, anon, authenticated;
grant execute on function public.complete_analysis_with_organization(uuid, uuid, jsonb, text[]) to service_role;

alter function public.read_import_batch(uuid, uuid) rename to read_import_batch_legacy;
create function public.read_import_batch(p_user uuid, p_batch uuid)
returns table (
  sealed boolean, item_index integer, job_id uuid, job_state text, job_error text,
  image_id uuid, canonical_id uuid, canonical_state text, canonical_error text, draft_id uuid,
  organization_outcome text, organization_category text, card_state text
)
language sql stable set search_path = ''
as $$
  select legacy.*, job.organization_outcome, job.organization_category, card.state
  from public.read_import_batch_legacy(p_user, p_batch) legacy
  left join public.analysis_jobs job on job.id = legacy.canonical_id and job.user_id = p_user
  left join public.cards card on card.id = legacy.draft_id and card.user_id = p_user
    and card.merged_into_id is null and not card.merged_archive
  order by legacy.item_index;
$$;
revoke all on function public.read_import_batch(uuid, uuid) from public, anon, authenticated;
grant execute on function public.read_import_batch(uuid, uuid) to service_role;

commit;
