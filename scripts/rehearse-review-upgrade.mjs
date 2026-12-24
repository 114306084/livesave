import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";

const url = new URL(process.env.LIVESAVE_UPGRADE_DATABASE_URL ?? "");
if (url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1" || process.env.LIVESAVE_DISPOSABLE_UPGRADE !== "1")
  throw Error("Requires an explicitly designated disposable loopback database");
const run = (input) => {
try { return execFileSync(process.env.LIVESAVE_PSQL ?? "psql", ["-X", "-w", "-v", "ON_ERROR_STOP=1", "-d", url.href], {
  input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"],
}); } catch (error) { throw Error(String(error.stderr ?? "Local psql failed")); }
};
const ids = {
  owner: "00000000-0000-4000-8000-000000000001", other: "00000000-0000-4000-8000-000000000002",
  shelf: "00000000-0000-4000-8000-000000000010", first: "00000000-0000-4000-8000-000000000011",
  second: "00000000-0000-4000-8000-000000000012", draft: "00000000-0000-4000-8000-000000000013",
  foreignCard: "00000000-0000-4000-8000-000000000014", image1: "00000000-0000-4000-8000-000000000015",
  image2: "00000000-0000-4000-8000-000000000016", merge: "00000000-0000-4000-8000-000000000017",
};
const { owner, other, shelf, first, second, draft, foreignCard, image1, image2, merge } = ids;
run(`
do $$ begin
  if to_regprocedure('public.read_import_batch_legacy(uuid,uuid)') is not null or exists (select from public.cards)
    then raise exception 'Expected an empty main deployment'; end if;
end $$;
insert into auth.users (id) values ('${owner}'),('${other}');
insert into public.categories (user_id,name) values ('${owner}','自訂升級');
insert into public.collections(id,user_id,name) values ('${shelf}','${owner}','舊集合');
insert into public.cards(id,user_id,category_id,title,state)
select entry.id::uuid, '${owner}', category.id, entry.title, entry.state
from public.categories category cross join (values
('${first}','舊收藏','confirmed'),('${second}','舊相關','confirmed'),('${draft}','舊草稿','draft')) entry(id,title,state)
where category.user_id='${owner}' and category.name='自訂升級';
insert into public.cards(id,user_id,category_id,title,state)
select '${foreignCard}','${other}',id,'不同帳號','draft' from public.categories where user_id='${other}' and preset_key='other';
insert into public.images(id,user_id,sha256,mime_type,byte_size)
values ('${image1}','${owner}',repeat('a',64),'image/png',10),('${image2}','${owner}',repeat('b',64),'image/png',10);
insert into public.card_images values ('${owner}','${first}','${image1}'),('${owner}','${first}','${image2}');
insert into public.card_collections values ('${owner}','${first}','${shelf}');
insert into public.merge_suggestions(id,user_id,first_card_id,second_card_id,reason)
values ('${merge}','${owner}','${first}','${second}','舊建議');
select public.create_import_batch('${owner}',1);
select set_config('request.jwt.claim.sub','${owner}',false);
select public.resolve_merge_suggestion('${merge}','accept');
`);
const sampleSize = Number(process.env.LIVESAVE_SEARCH_SAMPLE_ROWS ?? 10000);
if (!Number.isSafeInteger(sampleSize) || sampleSize < 1 || sampleSize > 1000000) {
  throw Error("LIVESAVE_SEARCH_SAMPLE_ROWS must be in 1–1000000");
}
run(`
insert into public.cards(user_id,category_id,title,summary,extracted_fields,state)
select '${owner}', category.id, '搜尋測試 '||n, repeat('路線與收藏段落 ', 20),
       jsonb_build_object('notes', repeat(n::text||' 餐廳  ＡＢＣ ', 12)), 'confirmed'
from public.categories category cross join generate_series(1,${sampleSize}) n
where category.user_id='${owner}' and category.preset_key='other';
`);
const cardsBytes = () => Number(run("select pg_total_relation_size('public.cards');")
  .match(/^\s*(\d+)\s*$/m)?.[1]);
for (const migration of readdirSync("supabase/migrations").filter((name) => name > "20261124000000").sort()) {
  const sql = readFileSync(`supabase/migrations/${migration}`, "utf8");
  if (migration.includes("normalized_card_search")) {
    const beforeBytes = cardsBytes();
    const report = run(sql.replace(/commit;\s*$/i, `
      select mode from pg_locks
      where pid = pg_backend_pid() and relation = 'public.cards'::regclass and granted;
      select pg_wal_lsn_diff(pg_current_wal_insert_lsn(), :'wal_before') as generated_wal_bytes;
      commit;`).replace(/begin;/i, `\\timing on
select pg_current_wal_insert_lsn() as wal_before \\gset
begin;
set local lock_timeout = '5s';`));
    if (!report.includes("AccessExclusiveLock")) throw Error("Expected search rewrite lock");
    console.log(JSON.stringify({ searchRewrite: { sampleSize, beforeBytes, afterBytes: cardsBytes(), psql: report.trim() } }));
  } else {
    run(sql);
  }
  console.log(`PASS applied ${migration}`);
}
run(`
select set_config('request.jwt.claim.sub','${owner}',false);
select public.resolve_merge_suggestion('${merge}','split');
set role authenticated;
do $$ declare item public.cards; snapshot jsonb; begin
  if exists (select from public.cards where id='${foreignCard}') then raise exception 'Cross-account leak'; end if;
  if not exists (select from public.cards where id='${first}' and title='舊收藏' and search_normalized like '%舊收藏%' and state='confirmed' and merged_into_id is null) then
    raise exception 'Legacy card or search changed';
  end if;
  if (select count(*) from public.card_images where card_id='${first}') <> 2 or
     not exists (select from public.card_collections where card_id='${first}' and collection_id='${shelf}') or
     not exists (select from public.merge_suggestions where id='${merge}' and split_at is not null) or
     not exists (select from public.analysis_jobs where user_id='${owner}' and state='awaiting_upload')
     then raise exception 'Legacy relations changed'; end if;
  update public.cards set summary='舊版本欄位修改' where id='${first}';
  if not found then raise exception 'Legacy write failed'; end if;
  select * into strict item from public.cards where id='${draft}' and state='draft';
  snapshot := jsonb_build_object('id',item.id,'title',item.title,'category',item.category_id,'fields',item.extracted_fields,'reasons',item.review_reasons,'ack',false);
  begin
    perform public.confirm_review_selection(jsonb_build_array(snapshot));
    raise exception using errcode='P0499', message='Ungated missing source';
  exception when raise_exception then null;
  end;
  perform public.confirm_review_selection(jsonb_build_array(snapshot||'{"ack":true}'::jsonb));
  if not exists (select from public.cards where id='${draft}' and human_reviewed_at is not null and archive_method='manual') then
    raise exception 'Human audit not recorded';
  end if;
end $$;
reset role;
notify pgrst, 'reload schema';
`);
console.log("PASS legacy collection, draft, batch, categories, multiple sources, reversible merge, RLS and legacy writes");
