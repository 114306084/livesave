import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const db = new PGlite();
const alice = "00000000-0000-4000-8000-000000000001";
const bob = "00000000-0000-4000-8000-000000000002";
const batch = "00000000-0000-4000-8000-000000000003";
const photo = "00000000-0000-4000-8000-000000000004";
const job = "00000000-0000-4000-8000-000000000005";
const sha = "a".repeat(64);

beforeAll(async () => {
  await db.exec(readFileSync("supabase/tests/platform-shim.sql", "utf8"));
  await db.query("insert into auth.users values ($1)", [bob]);
  for (const migration of ["20261123000100_foundation", "20261123000200_job_leases", "20261123000300_ingestion_contract"]) {
    await db.exec(readFileSync(`supabase/migrations/${migration}.sql`, "utf8"));
  }
  await db.query("insert into auth.users values ($1)", [alice]);
  await db.query("insert into import_batches (id,user_id,expected_count) values ($1,$2,2)", [batch, alice]);
  await db.query("insert into images (id,user_id,sha256,mime_type,byte_size) values ($1,$2,$3,'image/png',123)", [photo, alice, sha]);
  await db.query("insert into analysis_jobs (id,user_id,batch_id,item_index,image_id,state) values ($1,$2,$3,0,$4,'queued')", [job, alice, batch, photo]);
  await db.query("insert into storage.objects values ('screenshots',$1), ('screenshots',$2)", [`${alice}/${photo}`, `${bob}/example`]);
});
afterAll(async () => db.close());

describe("PostgreSQL migrations", () => {
  it("backfills and seeds the seven presets and keeps screenshots private", async () => {
    const presets = await db.query("select user_id, count(*)::int as count from categories group by user_id order by user_id");
    expect(presets.rows).toEqual([{ user_id: alice, count: 7 }, { user_id: bob, count: 7 }]);
    const bucket = await db.query("select public, file_size_limit from storage.buckets where id='screenshots'");
    expect(bucket.rows).toEqual([{ public: false, file_size_limit: 10485760 }]);
  });

  it("enforces account isolation, protected presets and a server-only queue", async () => {
    await db.exec("set role authenticated");
    try {
      await db.query("select set_config('request.jwt.claim.sub', $1, false)", [bob]);
      expect((await db.query("select * from analysis_jobs")).rows).toEqual([]);
      expect((await db.query("select name from storage.objects")).rows).toEqual([{ name: `${bob}/example` }]);
      expect((await db.query("delete from categories where preset_key is not null returning id")).rows).toEqual([]);
      const custom = await db.query<{ id: string }>("insert into categories (user_id,name) values ($1,'測試') returning id", [bob]);
      await db.query("update categories set name='已修改' where id=$1", [custom.rows[0].id]);
      await db.query("delete from categories where id=$1", [custom.rows[0].id]);
      await expect(db.query("insert into categories (user_id,name) values ($1,'跨帳號')", [alice])).rejects.toMatchObject({ code: "42501" });
      await expect(db.query("select * from claim_analysis_jobs()")).rejects.toMatchObject({ code: "42501" });
      await expect(db.query("insert into storage.objects values ('screenshots',$1)", [`${bob}/direct`])).rejects.toMatchObject({ code: "42501" });
    } finally {
      await db.exec("reset role");
    }
  });

  it("deduplicates hashes within a user and prevents cross-owner links", async () => {
    await expect(db.query("insert into images (user_id,sha256,mime_type,byte_size) values ($1,$2,'image/png',123)", [alice, sha])).rejects.toMatchObject({ code: "23505" });
    await db.query("insert into images (user_id,sha256,mime_type,byte_size) values ($1,$2,'image/png',123)", [bob, sha]);
    await expect(db.query("insert into analysis_jobs (user_id,batch_id,item_index) values ($1,$2,1)", [bob, batch])).rejects.toMatchObject({ code: "23503" });
    await expect(db.query("insert into analysis_jobs (user_id,batch_id,item_index,image_id,state) values ($1,$2,1,$3,'queued')", [alice, batch, photo])).rejects.toMatchObject({ code: "23505" });
    await db.query("insert into analysis_jobs (user_id,batch_id,item_index,image_id,state) values ($1,$2,1,$3,'duplicate')", [alice, batch, photo]);
  });

  it("claims once, backs off, recovers an expired lease and fences old workers", async () => {
    const claim = () => db.query<{ lease_token: string; attempts: number }>("select lease_token, attempts from claim_analysis_jobs()");
    const finish = (token: string, error: string | null) =>
      db.query("select finish_analysis_job($1,$2,$3,$4) as accepted", [job, token, error ? null : '{"title":"sample"}', error]);
    const ready = () => db.query("update analysis_jobs set next_attempt_at=now() where id=$1", [job]);

    const first = (await claim()).rows[0];
    expect(first.attempts).toBe(1);
    expect((await claim()).rows).toEqual([]);
    expect((await finish(first.lease_token, "provider_timeout")).rows).toEqual([{ accepted: true }]);
    expect((await claim()).rows).toEqual([]);
    await ready();
    const second = (await claim()).rows[0];
    await db.query("update analysis_jobs set lease_expires_at=now() where id=$1", [job]);
    expect((await finish(second.lease_token, null)).rows).toEqual([{ accepted: false }]);
    expect((await claim()).rows).toEqual([]);
    await ready();
    const third = (await claim()).rows[0];
    expect(third.attempts).toBe(3);
    expect((await finish(first.lease_token, null)).rows).toEqual([{ accepted: false }]);
    expect((await finish(third.lease_token, "provider_rate_limited")).rows).toEqual([{ accepted: true }]);
    expect((await db.query("select state,error_code from analysis_jobs where id=$1", [job])).rows).toEqual([
      { state: "failed", error_code: "provider_rate_limited" },
    ]);
    expect((await claim()).rows).toEqual([]);
  });
});
