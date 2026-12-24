import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it } from "vitest";
import { searchPatterns } from "../src/contracts/search";

const db = new PGlite();
const user = "00000000-0000-4000-8000-000000000001";

beforeAll(async () => {
  await db.exec(readFileSync("supabase/tests/platform-shim.sql", "utf8"));
  const migrations = readdirSync("supabase/migrations").sort();
  const latest = migrations.pop()!;
  for (const name of migrations) await db.exec(readFileSync(`supabase/migrations/${name}`, "utf8"));
  await db.query("insert into auth.users values ($1)", [user]);
  const insert = (title: string, summary: string, fields: object) => db.query(
    `insert into cards (user_id,category_id,title,summary,extracted_fields)
     select $1,id,$2,$3,$4 from categories where user_id=$1 and preset_key='food'`, [user, title, summary, JSON.stringify(fields)]);
  await insert("小日子咖啡", "手沖與甜點", { venue: "小日子咖啡", address: "臺北市大安區 101 號", price: null });
  await insert("阿明牛肉麵", "Beef Noodle", { venue: "阿明牛肉麵", address: "台中市", price: "１５０元" });
  // Existing cards must be searchable right after the upgrade.
  await db.exec(readFileSync(`supabase/migrations/${latest}`, "utf8"));
}, 30_000);
afterAll(async () => db.close());

async function search(keyword: string) {
  const patterns = searchPatterns(keyword);
  const where = patterns.map((_, index) => `search_normalized ilike $${index + 1}`).join(" and ") || "true";
  return (await db.query<{ title: string }>(`select title from cards where ${where} order by title`, patterns)).rows.map(({ title }) => title);
}

it.each([
  ["台北 咖啡", ["小日子咖啡"]], ["咖啡　臺北", ["小日子咖啡"]], ["大安 咖啡", ["小日子咖啡"]],
  ["大安區101號", ["小日子咖啡"]], ["150", ["阿明牛肉麵"]], ["beef noodle", ["阿明牛肉麵"]], ["咖啡 台中", []],
  ["price", []], ["venue", []], ["null", []], ["%", []], ["甜點台北", []],
])("searches card content for %s", async (keyword, titles) => {
  expect(await search(keyword)).toEqual(titles);
});

it("ignores blank input, repeats and overly long queries", async () => {
  expect(await search("  　 ")).toHaveLength(2);
  expect(searchPatterns("a a_b")).toEqual(["%a%", "%a\\_b%"]);
  expect(searchPatterns("1 2 3 4 5 6 7 8 9")).toHaveLength(8);
});
