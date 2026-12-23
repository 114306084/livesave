import { createHash, randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getBatchState, type JobState } from "../src/contracts/jobs";

const db = new PGlite();
const owner = randomUUID();
const other = randomUUID();
const migrationDirectory = "supabase/migrations";

beforeAll(async () => {
  await db.exec(readFileSync("supabase/tests/platform-shim.sql", "utf8"));
  for (const migration of readdirSync(migrationDirectory).filter((file) => file.endsWith(".sql")).sort()) {
    await db.exec(readFileSync(`${migrationDirectory}/${migration}`, "utf8"));
  }
  await db.query("insert into auth.users values ($1), ($2)", [owner, other]);
});

afterAll(async () => db.close());

describe("batch database constraints", () => {
  it.each([30, 50])("tracks %i per-item outcomes without exposing another account", async (count) => {
    const batch = randomUUID();
    const image = randomUUID();
    const sha = createHash("sha256").update(image).digest("hex");
    await db.query("insert into import_batches (id, user_id, expected_count) values ($1, $2, $3)", [batch, owner, count]);
    await db.query("insert into images (id, user_id, sha256, mime_type, byte_size) values ($1, $2, $3, 'image/png', 42)", [image, owner, sha]);
    await db.query(
      "insert into analysis_jobs (user_id, batch_id, item_index) select $1, $2, idx from generate_series(0, $3::integer - 1) as idx",
      [owner, batch, count],
    );
    await db.query("update analysis_jobs set state='queued', image_id=$2 where batch_id=$1 and item_index=0", [batch, image]);
    await db.query("update analysis_jobs set state='duplicate', image_id=$2 where batch_id=$1 and item_index=1", [batch, image]);
    await db.query("update analysis_jobs set state='failed', error_code='invalid_image' where batch_id=$1 and item_index=2", [batch]);
    await db.query("update analysis_jobs set state='failed', error_code='upload_failed' where batch_id=$1 and item_index>=3", [batch]);
    await db.query("update import_batches set sealed_at=now() where id=$1", [batch]);
    await expect(db.query("insert into analysis_jobs (user_id, batch_id, item_index) values ($1, $2, 0)", [owner, batch]))
      .rejects.toMatchObject({ code: "23505" });

    await db.exec("set role authenticated");
    try {
      await db.query("select set_config('request.jwt.claim.sub', $1, false)", [other]);
      expect((await db.query("select id from import_batches where id=$1", [batch])).rows).toEqual([]);
      expect((await db.query("select id from analysis_jobs where batch_id=$1", [batch])).rows).toEqual([]);
      await db.query("select set_config('request.jwt.claim.sub', $1, false)", [owner]);
      const { rows } = await db.query<{ item_index: number; state: JobState; error_code: string | null; image_id: string | null }>(
        "select item_index, state, error_code, image_id from analysis_jobs where batch_id=$1 order by item_index", [batch],
      );
      expect(rows.map((row) => row.item_index)).toEqual(Array.from({ length: count }, (_, index) => index));
      expect(rows.slice(0, 4)).toEqual([
        { item_index: 0, state: "queued", error_code: null, image_id: image },
        { item_index: 1, state: "duplicate", error_code: null, image_id: image },
        { item_index: 2, state: "failed", error_code: "invalid_image", image_id: null },
        { item_index: 3, state: "failed", error_code: "upload_failed", image_id: null },
      ]);
      expect(getBatchState(true, rows.map((row) => row.state))).toBe("processing");
      await expect(db.query("update analysis_jobs set state='succeeded' where batch_id=$1", [batch]))
        .rejects.toMatchObject({ code: "42501" });
    } finally {
      await db.exec("reset role");
    }

    await db.query("update analysis_jobs set state='succeeded', result='{}' where batch_id=$1 and item_index=0", [batch]);
    const completed = await db.query<{ state: JobState }>("select state from analysis_jobs where batch_id=$1", [batch]);
    expect(getBatchState(true, completed.rows.map((row) => row.state))).toBe("partial_failure");
  });

  it("rejects a 51-image batch and index 50", async () => {
    await expect(db.query("insert into import_batches (user_id, expected_count) values ($1, 51)", [owner]))
      .rejects.toMatchObject({ code: "23514" });
    const { rows: [batch] } = await db.query<{ id: string }>(
      "insert into import_batches (user_id, expected_count) values ($1, 50) returning id", [owner],
    );
    await expect(db.query("insert into analysis_jobs (user_id, batch_id, item_index) values ($1, $2, 50)", [owner, batch.id]))
      .rejects.toMatchObject({ code: "23514" });
  });
});

it("keeps the category chosen for each file and rejects unknown ones", async () => {
  const create = (categories: (string | null)[]) => db.query<{ batch: { batchId: string } }>(
    "select create_sorted_import($1, 2, array['a.png', 'b.png'], $2::text[]) as batch", [owner, categories],
  );
  const { batchId } = (await create(["food", null])).rows[0].batch;
  expect((await db.query("select original_filename, chosen_category from analysis_jobs where batch_id=$1 order by item_index", [batchId])).rows)
    .toEqual([{ original_filename: "a.png", chosen_category: "food" }, { original_filename: "b.png", chosen_category: null }]);
  await expect(create(["food"])).rejects.toThrow("invalid import categories");
  await expect(create(["food", "unknown"])).rejects.toMatchObject({ code: "23514" });
  expect((await db.query(`select has_function_privilege('authenticated',
    'public.create_sorted_import(uuid,integer,text[],text[])', 'EXECUTE') as allowed`)).rows).toEqual([{ allowed: false }]);
});
