begin;

create table public.import_batches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  expected_count integer not null check (expected_count between 1 and 50),
  sealed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, id)
);

create table public.images (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  object_path text generated always as (user_id::text || '/' || id::text) stored,
  mime_type text not null check (mime_type in ('image/png', 'image/jpeg', 'image/webp')),
  byte_size integer not null check (byte_size between 1 and 10485760),
  created_at timestamptz not null default now(),
  unique (user_id, sha256),
  unique (user_id, id),
  unique (object_path)
);

create table public.analysis_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  batch_id uuid not null,
  item_index integer not null check (item_index between 0 and 49),
  image_id uuid,
  state text not null default 'awaiting_upload'
    check (state in ('awaiting_upload', 'queued', 'running', 'retry_wait', 'succeeded', 'failed', 'duplicate')),
  attempts integer not null default 0 check (attempts between 0 and 3),
  next_attempt_at timestamptz not null default now(),
  lease_expires_at timestamptz,
  lease_token uuid,
  error_code text check (error_code in (
    'upload_failed', 'invalid_image', 'image_unavailable', 'provider_timeout',
    'provider_rate_limited', 'provider_unavailable', 'provider_refusal', 'invalid_ai_output', 'worker_interrupted'
  )),
  result jsonb,
  created_at timestamptz not null default now(),
  foreign key (user_id, batch_id) references public.import_batches (user_id, id) on delete cascade,
  foreign key (user_id, image_id) references public.images (user_id, id) on delete cascade,
  unique (batch_id, item_index),
  check ((state = 'running') = (lease_token is not null and lease_expires_at is not null)),
  check ((lease_token is null) = (lease_expires_at is null)),
  check (state in ('awaiting_upload', 'failed') or image_id is not null),
  check ((state = 'succeeded') = (result is not null)),
  check (result is null or jsonb_typeof(result) = 'object'),
  check ((state in ('failed', 'retry_wait')) = (error_code is not null))
);

create index analysis_jobs_ready on public.analysis_jobs (next_attempt_at, created_at, id)
  where state in ('queued', 'retry_wait');
create index analysis_jobs_leased on public.analysis_jobs (lease_expires_at) where state = 'running';
create unique index analysis_jobs_one_analysis_per_image on public.analysis_jobs (user_id, image_id)
  where state in ('queued', 'running', 'retry_wait', 'succeeded');
create index analysis_jobs_image on public.analysis_jobs (user_id, image_id);

create table public.categories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  preset_key text check (preset_key in ('class_notes', 'food', 'travel', 'lodging', 'event', 'shopping', 'other')),
  unique (user_id, name),
  unique (user_id, preset_key),
  unique (user_id, id)
);

create function public.seed_user_categories(target_user uuid) returns void
language sql security definer set search_path = ''
as $$
  insert into public.categories (user_id, preset_key, name) values
    (target_user, 'class_notes', '課堂筆記'),
    (target_user, 'food', '美食'),
    (target_user, 'travel', '旅遊'),
    (target_user, 'lodging', '住宿'),
    (target_user, 'event', '活動／競賽'),
    (target_user, 'shopping', '想買商品'),
    (target_user, 'other', '其他')
  on conflict (user_id, preset_key) do nothing;
$$;
revoke all on function public.seed_user_categories(uuid) from public, anon, authenticated;

create function public.on_auth_user_created() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform public.seed_user_categories(new.id);
  return new;
end;
$$;
revoke all on function public.on_auth_user_created() from public, anon, authenticated;
create trigger livesave_seed_categories after insert on auth.users
  for each row execute function public.on_auth_user_created();
select public.seed_user_categories(id) from auth.users;

create table public.collections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  unique (user_id, name),
  unique (user_id, id)
);

create table public.cards (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  category_id uuid not null,
  title text not null check (char_length(btrim(title)) between 1 and 200),
  summary text not null default '',
  extracted_fields jsonb not null default '{}' check (jsonb_typeof(extracted_fields) = 'object'),
  state text not null default 'draft' check (state in ('draft', 'confirmed')),
  created_at timestamptz not null default now(),
  foreign key (user_id, category_id) references public.categories (user_id, id) on delete no action,
  unique (user_id, id)
);
create index cards_category on public.cards (user_id, category_id);
create index cards_library on public.cards (user_id, state, created_at desc, id);

create table public.card_images (
  user_id uuid not null,
  card_id uuid not null,
  image_id uuid not null,
  primary key (card_id, image_id),
  foreign key (user_id, card_id) references public.cards (user_id, id) on delete cascade,
  foreign key (user_id, image_id) references public.images (user_id, id) on delete no action
);
create index card_images_image on public.card_images (user_id, image_id);

create table public.card_collections (
  user_id uuid not null,
  card_id uuid not null,
  collection_id uuid not null,
  primary key (card_id, collection_id),
  foreign key (user_id, card_id) references public.cards (user_id, id) on delete cascade,
  foreign key (user_id, collection_id) references public.collections (user_id, id) on delete cascade
);
create index card_collections_collection on public.card_collections (user_id, collection_id);

create table public.merge_suggestions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  first_card_id uuid not null,
  second_card_id uuid not null,
  reason text not null,
  state text not null default 'pending' check (state in ('pending', 'accepted', 'rejected')),
  check (first_card_id < second_card_id),
  unique (user_id, first_card_id, second_card_id),
  foreign key (user_id, first_card_id) references public.cards (user_id, id) on delete cascade,
  foreign key (user_id, second_card_id) references public.cards (user_id, id) on delete cascade
);

do $$
declare table_name text;
begin
  foreach table_name in array array[
    'import_batches', 'images', 'analysis_jobs', 'categories', 'collections',
    'cards', 'card_images', 'card_collections', 'merge_suggestions'
  ] loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format('revoke all on public.%I from public, anon, authenticated', table_name);
    execute format('grant select on public.%I to authenticated', table_name);
    execute format('grant select, insert, update, delete on public.%I to service_role', table_name);
    execute format(
      'create policy own_read on public.%I for select to authenticated using (user_id = (select auth.uid()))',
      table_name
    );
  end loop;
end;
$$;

grant insert (user_id, name), update (name), delete on public.categories to authenticated;
create policy custom_category_insert on public.categories for insert to authenticated
  with check (user_id = (select auth.uid()) and preset_key is null);
create policy custom_category_update on public.categories for update to authenticated
  using (user_id = (select auth.uid()) and preset_key is null)
  with check (user_id = (select auth.uid()) and preset_key is null);
create policy custom_category_delete on public.categories for delete to authenticated
  using (user_id = (select auth.uid()) and preset_key is null);

grant insert (user_id, name), update (name), delete on public.collections to authenticated;
create policy own_collection_write on public.collections for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

grant update (category_id, title, summary, extracted_fields, state), delete on public.cards to authenticated;
create policy own_card_update on public.cards for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy own_card_delete on public.cards for delete to authenticated
  using (user_id = (select auth.uid()));

grant insert, delete on public.card_collections to authenticated;
create policy own_card_collection_write on public.card_collections for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('screenshots', 'screenshots', false, 10485760, array['image/png', 'image/jpeg', 'image/webp']);

create policy own_screenshot_read on storage.objects for select to authenticated
  using (bucket_id = 'screenshots' and (storage.foldername(name))[1] = (select auth.uid())::text);

commit;
