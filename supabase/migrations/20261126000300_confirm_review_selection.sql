begin;

create function public.confirm_review_selection(selection jsonb)
returns integer
language plpgsql set search_path = '' as $$
declare
  snapshot jsonb;
  card public.cards;
  needs_ack boolean;
  confirmed integer := 0;
begin
  if auth.uid() is null or jsonb_typeof(selection) is distinct from 'array' then
    raise exception 'invalid review selection';
  end if;
  if jsonb_array_length(selection) not between 1 and 100 then
    raise exception 'invalid review size';
  end if;
  for snapshot in select value from jsonb_array_elements(selection) order by value->>'id' loop
    select * into card from public.cards
    where id = (snapshot->>'id')::uuid and user_id = auth.uid()
      and state = 'draft' and merged_into_id is null and not merged_archive for update;
    if not found or (snapshot->>'title') is distinct from card.title
      or (snapshot->>'category') is distinct from card.category_id::text
      or (snapshot->'fields') is distinct from card.extracted_fields
      or (snapshot->'reasons') is distinct from to_jsonb(card.review_reasons) then
      raise exception 'review item changed';
    end if;
    needs_ack := exists (select 1 from unnest(card.review_reasons) reason where reason <> 'source_unverified')
      or not exists (select 1 from public.card_images where card_id = card.id and user_id = card.user_id);
    if needs_ack and (snapshot->'ack') is distinct from 'true'::jsonb then
      raise exception 'review risk must be acknowledged individually';
    end if;
    update public.cards set state = 'confirmed' where id = card.id;
    confirmed := confirmed + 1;
  end loop;
  return confirmed;
end;
$$;
revoke all on function public.confirm_review_selection(jsonb) from public, anon;
grant execute on function public.confirm_review_selection(jsonb) to authenticated;
commit;
