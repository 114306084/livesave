import { createHmac } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { verifiedCronMinute } from "../src/server/cron-auth";
import { expect, it } from "vitest";

it("dispatches only due jobs, only with free confirmation, and excludes application roles", async () => {
  const db = new PGlite({ extensions: { pgcrypto } });
  try {
    await db.exec(readFileSync("supabase/tests/platform-shim.sql", "utf8"));
    for (const name of readdirSync("supabase/migrations").filter((file) => file.endsWith(".sql")).sort()) {
      await db.exec(readFileSync(`supabase/migrations/${name}`, "utf8"));
    }
    expect((await db.query("select livesave_private.dispatch_analysis_tick() as sent")).rows).toEqual([{ sent: null }]);
    await db.exec(`
      create extension pgcrypto;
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
        ('livesave_worker_cron_secret', repeat('x', 40));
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
    await db.exec("grant usage on schema vault to authenticated; grant select on vault.decrypted_secrets to authenticated");
    expect((await tick()).rows).toEqual([{ sent: null }]);
    await db.exec("revoke select on vault.decrypted_secrets from authenticated");
    expect((await tick()).rows).toEqual([{ sent: 1 }]);
    const called = await db.query<{ url: string; headers: Record<string,string>; timeout: number }>(
      "select url, headers, timeout from net.called",
    );
    const request = called.rows[0];
    expect(request.url).toBe("https://example.test/api/worker/analysis");
    expect(request.timeout).toBe(55000);
    expect(JSON.stringify(request.headers)).not.toContain("x".repeat(40));
    const headers = new Headers(request.headers);
    const signedAt = Number(headers.get("x-livesave-cron-time")) * 1000;
    const minute = verifiedCronMinute(headers, "x".repeat(40), signedAt);
    expect(minute).toBeGreaterThan(0);
    expect(verifiedCronMinute(headers, "x".repeat(40), signedAt + 71_000)).toBeNull();
    expect(verifiedCronMinute(headers, "wrong", signedAt)).toBeNull();
    const expected = createHmac("sha256", "x".repeat(40)).update(`livesave-analysis-cron-v1:${signedAt / 1000}`).digest("hex");
    expect(headers.get("x-livesave-cron-signature")).toBe(expected);
    const consume = () => db.query("select consume_analysis_cron_tick($1) as consumed", [minute]);
    expect((await consume()).rows).toEqual([{ consumed: true }]);
    expect((await consume()).rows).toEqual([{ consumed: false }]);
    await db.query("select * from public.claim_next_analysis(15)");
    expect((await tick()).rows).toEqual([{ sent: null }]);
    await db.exec("set role authenticated");
    await expect(tick()).rejects.toMatchObject({ code: "42501" });
  } finally {
    await db.close();
  }
});
