import { expect, it } from "vitest";
import { countdown, placeOf } from "../src/contracts/browse";
import { categoryFields } from "../src/contracts/analysis";
import { searchPatterns } from "../src/contracts/search";
import { createDemoClient } from "../src/demo/client";
import { demoTables } from "../src/demo/data";
import { demoPicture } from "../src/demo/picture";

const now = new Date(2026, 11, 25, 12);
const client = () => createDemoClient(demoTables(now));

async function search(keyword: string) {
  let query = client().from("cards").select("title").eq("state", "confirmed").is("merged_into_id", null);
  for (const pattern of searchPatterns(keyword)) query = query.ilike("search_normalized", pattern);
  return ((await query).data ?? []).map(({ title }) => title);
}

it("searches titles, summaries and field values like the database does", async () => {
  expect(await search("臺北 咖啡")).toEqual(["慢慢咖啡"]);
  expect(await search("牛肉湯")).toEqual(["巷口牛肉湯"]);
  expect(await search("venue")).toEqual([]);
  expect(await search("%")).toEqual([]);
});

it("fills every field its category defines, and nothing else", () => {
  for (const { category_id, extracted_fields } of demoTables(now).cards) {
    expect(Object.keys(extracted_fields).sort()).toEqual([...categoryFields[category_id as keyof typeof categoryFields]].sort());
  }
});

it("always has an event about to close and places to filter by", () => {
  const cards = demoTables(now).cards.map((card) => ({ title: card.title, summary: card.summary, createdAt: card.created_at,
    fields: card.extracted_fields, preset: card.category_id as keyof typeof categoryFields }));
  expect(countdown(cards[0], now)?.days).toBe(9);
  expect(new Set(cards.map(placeOf))).toContain("台南");
});

it("moves a confirmed draft into the library and returns copies, not live rows", async () => {
  const demo = client();
  const drafts = await demo.from("cards").select("id").eq("state", "draft");
  expect(drafts.data).toHaveLength(2);
  const id = drafts.data![0].id;
  expect((await demo.from("cards").update({ state: "confirmed" }).eq("id", id).eq("state", "draft").select("id").maybeSingle()).data).toMatchObject({ id });
  expect((await demo.from("cards").update({ state: "confirmed" }).eq("id", id).eq("state", "draft").select("id").maybeSingle()).data).toBeNull();
  const saved = await demo.from("cards").select("title").eq("id", id).maybeSingle();
  saved.data!.title = "changed";
  expect((await demo.from("cards").select("title").eq("id", id).maybeSingle()).data!.title).not.toBe("changed");
});

it("keeps categories that still hold cards and refuses repeated names", async () => {
  const demo = client();
  expect((await demo.from("categories").delete().eq("id", "food")).error).toBeTruthy();
  expect((await demo.from("collections").insert({ name: "讀書用" })).error).toBeTruthy();
});

it("escapes text in the drawn screenshots", () => {
  const picture = demoPicture({ motif: "notes", title: `<script>&"`, lines: [] });
  expect(picture).not.toContain("<script>");
});
