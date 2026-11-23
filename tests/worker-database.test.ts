import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { expect, it } from "vitest";

it("persists quota cooldown and atomically commits a lease, draft and source", async () => {
  const db = new PGlite();
  const owner = "00000000-0000-4000-8000-000000000001";
  try {
    await db.exec(readFileSync("supabase/tests/platform-shim.sql", "utf8"));
    for (const file of readdirSync("supabase/migrations").filter((name) => name.endsWith(".sql")).sort()) {
      await db.exec(readFileSync(`supabase/migrations/${file}`, "utf8"));
    }
    await db.query("insert into auth.users values ($1)", [owner]);
    const batch = await db.query<{ value: { batchId: string } }>(
      "select create_import_batch($1,1) as value", [owner],
    );
    const { batchId } = batch.rows[0].value;
    await db.query("select transition_import_item($1,$2,0,'prepare')", [owner, batchId]);
    await db.query("select transition_import_item($1,$2,0,'complete',$3,'image/png',42)", [owner, batchId, "a".repeat(64)]);

    const claim = () => db.query<{ id: string; lease_token: string }>("select id,lease_token from claim_next_analysis(15)");
    const first = (await claim()).rows[0];
    expect(first).toBeDefined();
    expect((await claim()).rows).toEqual([]);
    await db.query("select defer_analysis_for_quota($1,$2,900)", [first.id, first.lease_token]);
    expect((await db.query("select state,attempts,error_code from analysis_jobs")).rows).toEqual([
      { state: "retry_wait", attempts: 0, error_code: "provider_rate_limited" },
    ]);
    expect((await claim()).rows).toEqual([]);
    await db.exec("update analysis_dispatch set next_request_at=now(); update analysis_jobs set next_attempt_at=now()");
    const second = (await claim()).rows[0];
    const output = { title: "拿鐵", summary: "咖啡店", extraction: { category: "other", fields: { notes: null } } };
    const complete = (token: string, value: unknown) => db.query<{ result: string | null }>(
      "select complete_analysis_with_draft($1,$2,$3) as result", [second.id, token, JSON.stringify(value)],
    );
    expect((await complete(first.lease_token, output)).rows[0].result).toBeNull();
    await expect(complete(second.lease_token, { ...output, extraction: { category: "invalid" } })).rejects.toThrow();
    expect((await db.query("select state from analysis_jobs")).rows).toEqual([{ state: "running" }]);
    const draft = (await complete(second.lease_token, output)).rows[0].result;
    expect(draft).toBeTruthy();
    expect((await complete(second.lease_token, output)).rows[0].result).toBeNull();
    expect((await db.query("select card_id,image_id from card_images")).rows).toEqual([{ card_id: draft, image_id: second.id }]);
    expect((await db.query("select state from cards where search_text ilike '%拿鐵%'")).rows).toEqual([{ state: "draft" }]);
  } finally {
    await db.close();
  }
});
