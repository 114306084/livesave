import { expect, it } from "vitest";
import { categoryFields, isAnalysisOutput } from "../src/contracts/analysis";
import { editableFields, organizationReasons, fieldPreset } from "../src/contracts/organization";

it("archives identifiable extraction despite optional null values", () => {
  expect(organizationReasons({ title: "拿鐵", summary: "", extraction: {
    category: "food", fields: { venue: null, dish: "拿鐵", price: null, address: null, url: null, extraInfo: null },
  } })).toEqual([]);
});

it("separates missing identity, ambiguous values and conflicting dates", () => {
  expect(organizationReasons({ title: "截圖", summary: "", extraction: {
    category: "other", fields: { notes: null },
  } })).toEqual(["category_unclear", "identity_missing"]);
  expect(organizationReasons({ title: "海景飯店", summary: "", extraction: {
    category: "lodging", fields: {
      property: "海景飯店", address: null, price: "可能是 3000", url: null, extraInfo: null,
      checkInText: "2026-12-11", checkOutText: "2026-12-10",
    },
  } })).toEqual(["important_field_unclear", "conflicting_dates"]);
});

it.each([
  "2026-02-30", "入住 2026-02-30 15:00", "2024-02-29 至 2024-02-30", "1900-02-29", "2025/02/29", "29/02/2025", "02/29/2025",
  "2026年4月31日", "31.04.2026", "04/31/2026", "February 30, 2026",
  "12/10 暫定", "29/02/25", "2026-12-10 not yet confirmed", "2026-12-10 tentative", "04/05/2026", "２０２６－０２－３０",
])("sends unclear date %s for review", (dateText) => {
  expect(organizationReasons({ title: "城市路跑", summary: "", extraction: {
    category: "event", fields: { eventName: "城市路跑", dateText, deadlineText: null, organizer: null, address: null, price: null, url: null, extraInfo: null },
  } })).toContain("important_field_unclear");
});

it.each(["2000-02-29", "2024/2/29", "29/02/2024", "02/29/2024", "29 February 2024", "2024年2月29日", "2月29日", null])(
  "accepts a valid or absent date (%s)", (dateText) => {
    expect(organizationReasons({ title: "城市路跑", summary: "", extraction: {
      category: "event", fields: { eventName: "城市路跑", dateText, deadlineText: null, organizer: null, address: null, price: null, url: null, extraInfo: null },
    } })).toEqual([]);
  },
);

it("does not use a generic venue as restaurant identity", () => {
  expect(organizationReasons({ title: "午餐推薦", summary: "", extraction: {
    category: "food", fields: { venue: "餐廳", dish: null, price: null, address: null, url: null, extraInfo: null },
  } })).toEqual(["identity_missing", "important_field_unclear"]);
});

it.each(["價格請洽 0800", "0800-123-456", "Call +886 2 2345 6789"])("flags contact text in prices (%s)", (price) => {
  expect(organizationReasons({ title: "旅行背包", summary: "", extraction: {
    category: "shopping", fields: { product: "旅行背包", brand: null, seller: null, price, url: null },
  } })).toEqual(["important_field_unclear"]);
});

it("archives coherent extractions unverified, but always leaves events to a person", async () => {
  const { archivesWithoutReview, preorganizationReasons } = await import("../src/contracts/organization");
  const examples = [
    ["class_notes", { course: "物理", topic: "牛頓運動定律" }],
    ["food", { venue: "同名咖啡", price: null }],
    ["travel", { destination: "日月潭" }],
    ["lodging", { property: "圓山大飯店" }],
    ["event", { eventName: "馬拉松", dateText: "2026-11-30" }],
    ["shopping", { product: "主機", url: null }],
    ["other", { notes: "主機百科" }],
  ] as const;
  for (const [category, fields] of examples) {
    const defaults = Object.fromEntries(categoryFields[category].map((key) => [key, null]));
    const output = { title: "待對照截圖", summary: "", extraction: { category, fields: { ...defaults, ...fields } } };
    if (!isAnalysisOutput(output)) throw Error("Invalid controlled output");
    expect(preorganizationReasons(output)).toEqual(["source_unverified"]);
    expect(archivesWithoutReview(output)).toBe(category !== "event");
    expect(archivesWithoutReview({ ...output, title: "截圖" })).toBe(false);
  }
});

it("tells which fields a card in a custom category holds", () => {
  expect(fieldPreset("travel", { venue: "阿明麵店" })).toBe("travel");
  expect(fieldPreset(null, { venue: "阿明麵店", dish: null })).toBe("food");
  expect(fieldPreset(null, { venue: null, product: "主機" })).toBe("shopping");
  expect(fieldPreset(null, { notes: "百科" })).toBeNull();
});

it("offers every field of a new category and keeps content from the old one", () => {
  for (const category of Object.keys(categoryFields) as (keyof typeof categoryFields)[]) {
    expect(editableFields(category, { notes: "IG 貼文" }).fields).toEqual(expect.arrayContaining([...categoryFields[category]]));
  }
  expect(editableFields("food", { notes: "IG 貼文" })).toEqual({
    fields: ["venue", "dish", "address", "price", "url", "extraInfo", "kind"], leftover: ["notes"],
  });
  // Clearing leftover text while typing must not remove its input. Values typed before a switch stay visible.
  expect(editableFields("food", { notes: "IG 貼文" }, { notes: "" }).leftover).toEqual(["notes"]);
  expect(editableFields("other", { venue: null }, { venue: "小日子" })).toEqual({ fields: ["notes"], leftover: ["venue"] });
  expect(editableFields("lodging", { bookingUrl: null, count: 2 }).fields).toEqual([...categoryFields.lodging, "bookingUrl", "kind"]);
  expect(editableFields(null, { venue: null, notes: "x" })).toEqual({ fields: ["venue", "notes"], leftover: [] });
});
