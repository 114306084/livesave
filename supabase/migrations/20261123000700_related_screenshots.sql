begin;

alter table public.cards
  add column merged_into_id uuid,
  add column merged_archive boolean not null default false,
  add foreign key (user_id, merged_into_id) references public.cards (user_id,id) on delete no action;
create index cards_merged_into on public.cards(user_id, merged_into_id) where merged_into_id is not null;

alter table public.merge_suggestions
  add column result_card_id uuid,
  add column split_at timestamptz,
  add column field_sources jsonb not null default '{}'::jsonb,
  add column conflict_fields text[] not null default '{}',
  add foreign key (user_id,result_card_id) references public.cards(user_id,id) on delete no action;

drop policy own_card_update on public.cards;
create policy own_card_update on public.cards for update to authenticated
using (user_id = (select auth.uid()) and merged_into_id is null and not merged_archive)
with check (user_id = (select auth.uid()) and merged_into_id is null and not merged_archive);
drop policy own_card_delete on public.cards;
create policy own_card_delete on public.cards for delete to authenticated
using (
  user_id = (select auth.uid()) and merged_into_id is null and not merged_archive
  and not exists (
    select 1 from public.merge_suggestions s where s.user_id = cards.user_id and s.state = 'accepted'
      and cards.id in (s.first_card_id, s.second_card_id, s.result_card_id)
  )
);

create function public.related_entity_key(output jsonb) returns text
language sql immutable set search_path = ''
as $$
  with extraction as (
    select output #>> '{extraction,category}' as category, output #> '{extraction,fields}' as fields
  ), names as (
    select category, case category
      when 'class_notes' then (fields->>'course') || ':' || (fields->>'topic')
      when 'food' then fields->>'venue'
      when 'travel' then fields->>'place'
      when 'lodging' then fields->>'property'
      when 'event' then fields->>'eventName'
      when 'shopping' then fields->>'product'
    end as name from extraction
  ), normalized as (
    select category, regexp_replace(lower(btrim(name)), '[[:space:][:punct:]]+', '', 'g') as name from names
  )
  select category || ':' || name from normalized where char_length(name) >= 3;
$$;
revoke all on function public.related_entity_key(jsonb) from public, anon, authenticated;

create function public.refresh_merge_suggestions() returns integer
language plpgsql security definer set search_path = ''
as $$
declare owner_id uuid := auth.uid(); added integer;
begin
  if owner_id is null then raise insufficient_privilege; end if;
  with candidate as materialized (
    select card.id, card.category_id, public.related_entity_key(job.result) as entity
    from public.cards card
    join public.analysis_jobs job on job.user_id = card.user_id and job.id = card.origin_job_id
    where card.user_id = owner_id and card.merged_into_id is null and not card.merged_archive
  )
  insert into public.merge_suggestions (user_id, first_card_id, second_card_id, reason)
  select owner_id, a.id, b.id, '擷取結果中的類別與對象名稱一致'
  from candidate a join candidate b on a.id < b.id and a.entity = b.entity and a.category_id = b.category_id
  where not exists (select 1 from public.merge_suggestions s
    where s.user_id = owner_id and s.first_card_id = a.id and s.second_card_id = b.id)
  order by a.id,b.id limit 100
  on conflict (user_id, first_card_id, second_card_id) do nothing;
  get diagnostics added = row_count;
  return added;
end;
$$;

create function public.resolve_merge_suggestion(suggestion_id uuid, decision text) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  owner_id uuid := auth.uid();
  suggestion public.merge_suggestions;
  first_card public.cards;
  second_card public.cards;
  result_id uuid;
  combined jsonb;
  sources jsonb;
  conflicts text[];
  first_images jsonb;
  second_images jsonb;
begin
  if owner_id is null then raise insufficient_privilege; end if;
  if decision is null or decision not in ('accept', 'reject', 'split') then raise invalid_parameter_value; end if;
  perform pg_advisory_xact_lock(hashtextextended(owner_id::text, 730));
  select * into suggestion from public.merge_suggestions where user_id = owner_id and id = suggestion_id for update;
  if not found then raise insufficient_privilege; end if;
  if decision = 'split' then
    if suggestion.state <> 'accepted' or suggestion.result_card_id is null then raise invalid_parameter_value; end if;
    if suggestion.split_at is not null then return suggestion.result_card_id; end if;
    update public.cards set merged_into_id = null where user_id = owner_id and merged_into_id = suggestion.result_card_id;
    update public.cards set merged_archive = true where user_id = owner_id and id = suggestion.result_card_id;
    update public.merge_suggestions set split_at = now() where id = suggestion.id;
    return suggestion.result_card_id;
  end if;
  if decision = 'reject' and suggestion.state = 'rejected' then return null; end if;
  if decision = 'accept' and suggestion.state = 'accepted' and suggestion.split_at is null then
    return suggestion.result_card_id;
  end if;
  if suggestion.state <> 'pending' then raise invalid_parameter_value; end if;
  if decision = 'reject' then
    update public.merge_suggestions set state = 'rejected' where id = suggestion.id;
    return null;
  end if;

  select * into strict first_card from public.cards where user_id = owner_id and id = suggestion.first_card_id for update;
  select * into strict second_card from public.cards where user_id = owner_id and id = suggestion.second_card_id for update;
  if first_card.merged_into_id is not null or second_card.merged_into_id is not null
     or first_card.merged_archive or second_card.merged_archive
     or first_card.category_id <> second_card.category_id then raise invalid_parameter_value; end if;

  select coalesce(jsonb_agg(image_id order by image_id), '[]') into first_images
    from public.card_images where user_id = owner_id and card_id = first_card.id;
  select coalesce(jsonb_agg(image_id order by image_id), '[]') into second_images
    from public.card_images where user_id = owner_id and card_id = second_card.id;

  with field as (
    select coalesce(a.key,b.key) as key, a.value as left_value, b.value as right_value
    from jsonb_each(first_card.extracted_fields) a full join jsonb_each(second_card.extracted_fields) b using (key)
  ), compared as (
    select *, nullif(left_value,'null'::jsonb) is not null and nullif(right_value,'null'::jsonb) is not null
      and left_value <> right_value as conflicting from field
  )
  select coalesce(jsonb_object_agg(key, case when conflicting then 'null'::jsonb
      else coalesce(nullif(left_value,'null'::jsonb),right_value,'null'::jsonb) end), '{}'),
    coalesce(jsonb_object_agg(key, jsonb_build_array(
      jsonb_build_object('cardId',first_card.id,'imageIds',first_images,'value',left_value),
      jsonb_build_object('cardId',second_card.id,'imageIds',second_images,'value',right_value))), '{}'),
    coalesce(array_agg(key order by key) filter (where conflicting), '{}')
  into combined, sources, conflicts from compared;

  insert into public.cards (user_id, category_id, title, summary, extracted_fields, state)
  values (owner_id, first_card.category_id, first_card.title, first_card.summary, combined,
    'draft')
  returning id into result_id;
  insert into public.card_images (user_id, card_id, image_id)
    select owner_id, result_id, image_id from public.card_images
    where user_id = owner_id and card_id in (first_card.id,second_card.id) on conflict do nothing;
  insert into public.card_collections (user_id, card_id, collection_id)
    select owner_id, result_id, collection_id from public.card_collections
    where user_id = owner_id and card_id in (first_card.id,second_card.id) on conflict do nothing;
  update public.cards set merged_into_id = result_id where user_id = owner_id and id in (first_card.id,second_card.id);
  update public.merge_suggestions set state = 'accepted', result_card_id = result_id, field_sources = sources, conflict_fields = conflicts
    where id = suggestion.id;
  return result_id;
end;
$$;
revoke all on function public.refresh_merge_suggestions(), public.resolve_merge_suggestion(uuid,text) from public, anon;
grant execute on function public.refresh_merge_suggestions(), public.resolve_merge_suggestion(uuid,text) to authenticated;

commit;
