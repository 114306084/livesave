begin;

alter table public.cards add column search_normalized text generated always as (
  regexp_replace(normalize(title || ' ' || summary || ' ' || extracted_fields::text, NFKC), '[[:space:]]+', '', 'g')
) stored;

commit;
