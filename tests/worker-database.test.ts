import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { expect, it } from "vitest";
import { isAnalysisOutput } from "../src/contracts/analysis";
import { organizationReasons } from "../src/contracts/organization";

it("persists quota cooldown and atomically commits a lease, draft and source", async () => {
  const db = new PGlite();
  const owner = "00000000-0000-4000-8000-000000000001";
  try {
    await db.exec(readFileSync("supabase/tests/platform-shim.sql", "utf8"));
    const upgrade = "20261124000100";
    for (const file of readdirSync("supabase/migrations").filter((name) => name.endsWith(".sql") && name < upgrade).sort()) {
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
    const migration = readdirSync("supabase/migrations").find((name) => name.startsWith(upgrade));
    if (!migration) throw new Error("Missing Sprint 5 migration");
    await db.exec(readFileSync(`supabase/migrations/${migration}`, "utf8"));
    const privileges = await db.query(`select
      has_function_privilege('anon', 'public.complete_analysis_with_organization(uuid,uuid,jsonb,text[])', 'EXECUTE') as anonymous,
      has_function_privilege('authenticated', 'public.complete_analysis_with_organization(uuid,uuid,jsonb,text[])', 'EXECUTE') as ordinary,
      has_column_privilege('authenticated', 'public.cards', 'archive_method', 'UPDATE') as write_archive_method`);
    expect(privileges.rows).toEqual([{ anonymous: false, ordinary: false, write_archive_method: false }]);
    expect((await db.query("select draft_id,organization_outcome from read_import_batch($1,$2)", [owner, batchId])).rows)
      .toEqual([{ draft_id: draft, organization_outcome: null }]);
    const cases = [
      { category: "other", fields: { notes: "帶傘出門" }, expected: [] },
      { category: "food", fields: { venue: "餐廳", dish: null, address: null, price: null, url: null, extraInfo: null },
        expected: ["identity_missing", "important_field_unclear"] },
      { category: "lodging", fields: { property: "海景飯店", address: null, price: null, url: null, extraInfo: null,
        checkInText: "2026-02-30", checkOutText: null }, expected: ["important_field_unclear"] },
      { category: "shopping", fields: { product: "登山包", brand: null, seller: null, price: "價格請洽 0800", url: null },
        expected: ["important_field_unclear"] },
      { category: "event", fields: { eventName: "城市路跑", dateText: "12/10 暫定", deadlineText: null,
        organizer: null, address: null, price: null, url: null, extraInfo: null }, expected: ["important_field_unclear"] },
    ];
    for (const [index, { category, fields, expected }] of cases.entries()) {
      const extraction = { ...output, extraction: { category, fields } };
      if (!isAnalysisOutput(extraction)) throw new Error("Invalid controlled extraction");
      const reasons = organizationReasons(extraction);
      expect(reasons).toEqual(expected);
      const created = await db.query<{ batch: { batchId: string } }>("select create_import_batch($1,1) as batch", [owner]);
      const nextBatch = created.rows[0].batch.batchId;
      await db.query("select transition_import_item($1,$2,0,'prepare')", [owner, nextBatch]);
      await db.query("select transition_import_item($1,$2,0,'complete',$3,'image/png',42)", [owner, nextBatch, String(index + 2).repeat(64)]);
      await db.exec("update analysis_dispatch set next_request_at=now()");
      const next = (await claim()).rows[0];
      const args = [next.id, next.lease_token, JSON.stringify(extraction), reasons];
      const sql = "select complete_analysis_with_organization($1,$2,$3,$4) as id";
      await expect(db.query(sql, [...args.slice(0, 3), ["invalid"]])).rejects.toThrow();
      const card = (await db.query<{ id: string }>(sql, args)).rows[0].id;
      expect((await db.query(sql, args)).rows).toEqual([{ id: null }]);
      const archived = (await db.query("select state, archive_method, review_reasons from cards where id=$1", [card])).rows[0];
      expect(archived).toEqual({ state: index ? "draft" : "confirmed", archive_method: index ? null : "automatic", review_reasons: reasons });
      const read = "select organization_outcome,card_state from read_import_batch($1,$2)";
      expect((await db.query(read, [owner, nextBatch])).rows).toEqual([
        { organization_outcome: index ? "review" : "automatic", card_state: index ? "draft" : "confirmed" },
      ]);
      const other = "00000000-0000-4000-8000-000000000002";
      expect((await db.query(read, [other, nextBatch])).rows).toEqual([]);
      if (!index) {
        // Exercise the old editor's projection and update as the signed-in owner.
        await db.query("select set_config('request.jwt.claim.sub', $1, false)", [owner]);
        await db.exec("set role authenticated");
        try {
          expect((await db.query(
            "select id, title, summary, category_id, extracted_fields from cards where id=$1 and state='confirmed'", [card],
          )).rows).toHaveLength(1);
          expect((await db.query(
            "update cards set title='舊版編輯', summary='留存' where id=$1 and state='confirmed' returning id", [card],
          )).rows).toEqual([{ id: card }]);
        } finally {
          await db.exec("reset role");
        }
        expect((await db.query("select card_id,image_id from card_images where card_id=$1", [card])).rows)
          .toEqual([{ card_id: card, image_id: next.id }]);
        expect((await db.query("select draft_id,organization_outcome from read_import_batch($1,$2)", [owner, nextBatch])).rows)
          .toEqual([{ draft_id: card, organization_outcome: "automatic" }]);
      }
      if (index) await db.query("update cards set state='confirmed' where id=$1", [card]);
      expect((await db.query("select archive_method,archived_at is not null as recorded from cards where id=$1", [card])).rows)
        .toEqual([{ archive_method: index ? "manual" : "automatic", recorded: true }]);
    }
    const legacyBatch = (await db.query<{ batch: { batchId: string } }>(
      "select create_import_batch($1,1) as batch", [owner],
    )).rows[0].batch.batchId;
    await db.query("select transition_import_item($1,$2,0,'prepare')", [owner, legacyBatch]);
    await db.query("select transition_import_item($1,$2,0,'complete',$3,'image/png',42)", [owner, legacyBatch, "f".repeat(64)]);
    await db.exec("update analysis_dispatch set next_request_at=now()");
    const legacy = (await claim()).rows[0];
    const legacyCard = (await db.query<{ id: string }>(
      "select complete_analysis_with_draft($1,$2,$3) as id", [legacy.id, legacy.lease_token, JSON.stringify(output)],
    )).rows[0].id;
    expect((await db.query("select state, archive_method from cards where id=$1", [legacyCard])).rows)
      .toEqual([{ state: "draft", archive_method: null }]);
    expect((await db.query("select state, archive_method from cards where id=$1", [draft])).rows)
      .toEqual([{ state: "draft", archive_method: null }]);
  } finally {
    await db.close();
  }
});
