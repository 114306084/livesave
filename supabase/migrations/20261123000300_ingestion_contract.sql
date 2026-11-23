begin;

-- Separate staging keeps incomplete uploads out of the originals read policy.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('screenshot-staging', 'screenshot-staging', false, 10485760,
        array['image/png', 'image/jpeg', 'image/webp']);

alter table public.analysis_jobs
  add column upload_requested_at timestamptz,
  add column storage_verified_at timestamptz,
  add constraint analysis_jobs_owner_id_unique unique (user_id, id);

-- The worker can create one draft per analysis, even when the response is retried.
alter table public.cards add column origin_job_id uuid;
alter table public.cards add constraint cards_origin_job_fk
  foreign key (user_id, origin_job_id) references public.analysis_jobs (user_id, id)
  on delete set null (origin_job_id);
alter table public.cards add constraint cards_origin_job_unique unique (origin_job_id);

commit;
