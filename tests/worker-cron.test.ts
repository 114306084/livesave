import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { expect, it } from "vitest";

it("dispatches only due jobs, only with free confirmation, and excludes application roles", async () => {
  const db = new PGlite();
  try {
    await db.exec(readFileSync("supabase/tests/platform-shim.sql", "utf8"));
    for (const name of readdirSync("supabase/migrations").filter((file) => file.endsWith(".sql")).sort()) {
      await db.exec(readFileSync(`supabase/migrations/${name}`, "utf8"));
    }
    expect((await db.query("select livesave_private.dispatch_analysis_tick() as sent")).rows).toEqual([{ sent: null }]);
    await db.exec(`
      create schema vault;
      create table vault.decrypted_secrets(name text, decrypted_secret text);
      create schema net;
      create table net.http_request_queue(headers jsonb);
      create table net.called(url text, headers jsonb, timeout integer);
      create function net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds integer)
      returns bigint language sql as $$
        insert into net.called values (url, headers, timeout_milliseconds) returning 1::bigint
      $$;
      insert into auth.users values ('00000000-0000-4000-8000-000000000001');
      insert into vault.decrypted_secrets values ('livesave_worker_url', 'https://example.test/api/worker/analysis'),
        ('livesave_worker_secret', repeat('x', 40));
    `);
    const tick = () => db.query("select livesave_private.dispatch_analysis_tick() as sent");
    expect((await tick()).rows).toEqual([{ sent: null }]);
    await db.exec(`
      insert into public.import_batches (id,user_id,expected_count) values
        ('00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001',1);
      insert into public.images (id,user_id,sha256,mime_type,byte_size) values
        ('00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000001',repeat('a',64),'image/png',12);
      insert into public.analysis_jobs (user_id,batch_id,image_id,item_index,state) values
        ('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002',
         '00000000-0000-4000-8000-000000000003',0,'queued');
    `);
    expect((await tick()).rows).toEqual([{ sent: null }]);
    await db.exec("insert into vault.decrypted_secrets values ('livesave_worker_free_confirmed','true')");
    await db.exec("update public.analysis_dispatch set next_request_at=now()+interval '1 minute'");
    expect((await tick()).rows).toEqual([{ sent: null }]);
    await db.exec("update public.analysis_dispatch set next_request_at=now()");
    await db.exec("grant usage on schema net to authenticated; grant select(headers) on net.http_request_queue to authenticated");
    expect((await tick()).rows).toEqual([{ sent: null }]);
    await db.exec("revoke select(headers) on net.http_request_queue from authenticated; grant update on net.http_request_queue to authenticated");
    expect((await tick()).rows).toEqual([{ sent: null }]);
    await db.exec("revoke update on net.http_request_queue from authenticated");
    expect((await tick()).rows).toEqual([{ sent: 1 }]);
    const called = await db.query("select url, headers->>'Authorization' = 'Bearer ' || repeat('x',40) as auth, timeout from net.called");
    expect(called.rows).toEqual([{ url: "https://example.test/api/worker/analysis", auth: true, timeout: 55000 }]);
    await db.query("select * from public.claim_next_analysis(15)");
    expect((await tick()).rows).toEqual([{ sent: null }]);
    await db.exec("set role authenticated");
    await expect(tick()).rejects.toMatchObject({ code: "42501" });
  } finally {
    await db.close();
  }
});
