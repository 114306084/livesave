import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { expect, it } from "vitest";

it("uses AI identity, isolates owners, preserves conflict provenance and restores original cards", async () => {
  const database = new PGlite();
  const owner = "00000000-0000-4000-8000-000000000001";
  const other = "00000000-0000-4000-8000-000000000002";
  try {
    await database.exec(readFileSync("supabase/tests/platform-shim.sql", "utf8"));
    for (const name of readdirSync("supabase/migrations").filter((file) => file.endsWith(".sql")).sort()) {
      await database.exec(readFileSync(`supabase/migrations/${name}`, "utf8"));
    }
    await database.query("insert into auth.users values ($1),($2)", [owner, other]);
    async function one(user: string, hash: string, venue: string, price: string) {
      const { rows } = await database.query<{ value: { batchId: string } }>("select create_import_batch($1,1) as value", [user]);
      const id = rows[0].value.batchId;
      await database.query("select transition_import_item($1,$2,0,'prepare')", [user,id]);
      await database.query("select transition_import_item($1,$2,0,'complete',$3,'image/png',12)", [user,id,hash.repeat(64)]);
      const claim = await database.query<{ id: string; lease_token: string }>("select id,lease_token from claim_analysis_jobs(1)");
      const job = claim.rows[0];
      const extraction = { title: venue, summary: "", extraction: { category: "food", fields: { venue, price, dish: null, address: null, url: null } } };
      await database.query("select complete_analysis_with_draft($1,$2,$3)", [job.id,job.lease_token,JSON.stringify(extraction)]);
    }
    await one(owner,"a","Cafe Mocha","100");
    await one(owner,"b","Cafe-Mocha","150");
    await one(owner,"c","Cafe Mocha","200");
    await one(other,"d","Cafe Mocha","100");

    await database.exec("set role authenticated");
    const impersonate = (id: string) => database.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);
    await impersonate(owner);
    expect((await database.query("select refresh_merge_suggestions() as count")).rows).toEqual([{ count: 3 }]);
    const candidates = await database.query<{ id: string }>("select s.id from merge_suggestions s join cards a on a.id=s.first_card_id join cards b on b.id=s.second_card_id order by (a.title<>b.title) desc, s.id");
    const [a,b] = candidates.rows;
    await impersonate(other);
    await expect(database.query("select resolve_merge_suggestion($1,'accept')",[a.id])).rejects.toMatchObject({ code: "42501" });
    expect((await database.query("select id from merge_suggestions")).rows).toEqual([]);
    await impersonate(owner);
    await database.query("select resolve_merge_suggestion($1,'reject')",[b.id]);
    const accepted = await database.query<{ id: string }>("select resolve_merge_suggestion($1,'accept') as id",[a.id]);
    const id = accepted.rows[0].id;
    expect((await database.query("select resolve_merge_suggestion($1,'accept') as id",[a.id])).rows).toEqual([{ id }]);
    expect((await database.query("select conflict_fields, jsonb_array_length(field_sources->'price') as sources from merge_suggestions where id=$1",[a.id])).rows)
      .toEqual([{ conflict_fields: ["price","venue"], sources: 2 }]);
    expect((await database.query("select count(*)::int as count from card_images where card_id=$1",[id])).rows).toEqual([{ count: 2 }]);
    expect((await database.query("select count(*)::int as count from cards where merged_into_id=$1",[id])).rows).toEqual([{ count: 2 }]);
    expect((await database.query("select extracted_fields->'price' as price from cards where id=$1",[id])).rows).toEqual([{ price: null }]);
    await database.query("select resolve_merge_suggestion($1,'split')",[a.id]);
    await database.query("select resolve_merge_suggestion($1,'split')",[a.id]);
    expect((await database.query("select merged_archive from cards where id=$1",[id])).rows).toEqual([{ merged_archive: true }]);
    expect((await database.query("select count(*)::int as count from cards where merged_into_id is null and not merged_archive")).rows).toEqual([{ count: 3 }]);
    const source = await database.query<{ id: string }>("select first_card_id as id from merge_suggestions where id=$1",[a.id]);
    const deleted = await database.query("delete from cards where id=$1 returning id", [source.rows[0].id]);
    expect(deleted.rows).toEqual([{ id: source.rows[0].id }]);
    const history = await database.query(
      "select first_card_id, state, jsonb_array_length(source_cards) as sources, split_revision is not null as revision from merge_suggestions where id=$1",[a.id],
    );
    expect(history.rows).toEqual([{ first_card_id: null, state: "accepted", sources: 2, revision: true }]);
    expect((await database.query("select count(*)::int as count from images")).rows).toEqual([{ count: 3 }]);
  } finally {
    await database.close();
  }
});
