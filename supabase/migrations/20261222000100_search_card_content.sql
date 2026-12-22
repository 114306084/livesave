begin;

-- Joins the values only, so a search never matches a field name such as "price".
-- The newline keeps a term from matching across the end of one value and the start of the next.
create function public.card_search_text(title text, summary text, fields jsonb)
returns text language sql immutable parallel safe set search_path = '' as $$
  select translate(concat_ws(chr(10),
    regexp_replace(normalize(title, NFKC), '[[:space:]]+', '', 'g'),
    regexp_replace(normalize(summary, NFKC), '[[:space:]]+', '', 'g'),
    (select string_agg(regexp_replace(normalize(field.value, NFKC), '[[:space:]]+', '', 'g'), chr(10) order by field.key)
      from jsonb_each_text(fields) field)
  ), '臺', '台');
$$;

-- Replaces the column from 20261126000100. This rewrites the cards table under an exclusive lock.
alter table public.cards drop column search_normalized;
alter table public.cards add column search_normalized text
  generated always as (public.card_search_text(title, summary, extracted_fields)) stored;

commit;
