begin;

-- History owns snapshots, while the live source references can be cleared when
-- a restored card is explicitly deleted by its owner.
alter table public.merge_suggestions
  add column source_cards jsonb not null default '[]'::jsonb,
  add column split_revision jsonb,
  alter column first_card_id drop not null,
  alter column second_card_id drop not null,
  drop constraint merge_suggestions_user_id_first_card_id_fkey,
  drop constraint merge_suggestions_user_id_second_card_id_fkey,
  add foreign key (user_id, first_card_id) references public.cards (user_id,id) on delete set null (first_card_id),
  add foreign key (user_id, second_card_id) references public.cards (user_id,id) on delete set null (second_card_id);

drop policy own_card_delete on public.cards;
create policy own_card_delete on public.cards for delete to authenticated
using (
  user_id = (select auth.uid()) and merged_into_id is null and not merged_archive
  and not exists (
    select 1 from public.merge_suggestions s
    where s.user_id = cards.user_id and s.state = 'accepted' and s.split_at is null
      and cards.id in (s.first_card_id, s.second_card_id, s.result_card_id)
  )
);

create function public.lock_collection_card_for_split() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    perform 1 from public.cards where user_id = old.user_id and id = old.card_id for share;
    return old;
  end if;
  perform 1 from public.cards where user_id = new.user_id and id = new.card_id for share;
  return new;
end;
$$;
revoke all on function public.lock_collection_card_for_split() from public, anon, authenticated;
create trigger lock_collection_card_for_split
before insert or delete on public.card_collections
for each row execute function public.lock_collection_card_for_split();

create function public.capture_merge_history() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.state = 'accepted' and new.source_cards = '[]'::jsonb then
    select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'title', c.title)
      order by (c.id = new.second_card_id)), '[]'::jsonb)
    into new.source_cards from public.cards c
    where c.user_id = new.user_id and c.id in (new.first_card_id,new.second_card_id);
  end if;
  if new.split_at is not null and new.split_revision is null then
    select jsonb_build_object(
      'title', c.title, 'summary', c.summary, 'fields', c.extracted_fields,
      'state', c.state, 'category', (
        select cat.name from public.categories cat where cat.user_id = c.user_id and cat.id = c.category_id
      ),
      'collections', (
        select coalesce(jsonb_agg(jsonb_build_object('id', collection.id, 'name', collection.name)
          order by collection.name), '[]'::jsonb)
        from public.card_collections link join public.collections collection
          on collection.user_id = link.user_id and collection.id = link.collection_id
        where link.user_id = c.user_id and link.card_id = c.id
      ),
      'imageIds', (
        select coalesce(jsonb_agg(source.image_id order by source.image_id), '[]'::jsonb)
        from public.card_images source where source.user_id = c.user_id and source.card_id = c.id
      )
    ) into strict new.split_revision
    from public.cards c where c.user_id = new.user_id and c.id = new.result_card_id;
  end if;
  return new;
end;
$$;
revoke all on function public.capture_merge_history() from public, anon, authenticated;
create trigger capture_merge_history
before update of state, split_at on public.merge_suggestions
for each row execute function public.capture_merge_history();

update public.merge_suggestions set state = state where state = 'accepted';

commit;
