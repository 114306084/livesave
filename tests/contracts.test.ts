import { describe, expect, it } from "vitest";
import { categoryFields, isAnalysisOutput } from "../src/contracts/analysis";
import { getBatchState } from "../src/contracts/jobs";

describe("screenshot extraction", () => {
  const base = { title: "截圖", summary: "" };

  it.each(Object.entries(categoryFields))("validates the %s category fields", (category, names) => {
    const fields = Object.fromEntries(names.map((name) => [name, null]));
    expect(isAnalysisOutput({ ...base, extraction: { category, fields } })).toBe(true);
    expect(isAnalysisOutput({ ...base, extraction: { category, fields: {} } })).toBe(false);
    expect(isAnalysisOutput({ ...base, extraction: { category, fields: { ...fields, extra: "x" } } })).toBe(false);
  });

  it("rejects blank titles, unknown categories and numeric prices", () => {
    const fields = { product: null, brand: null, seller: null, price: 15, url: null };
    expect(isAnalysisOutput({ ...base, extraction: { category: "shopping", fields } })).toBe(false);
    expect(isAnalysisOutput({ ...base, extraction: { category: "custom", fields } })).toBe(false);
    expect(isAnalysisOutput({ ...base, title: "  ", extraction: { category: "other", fields: { notes: null } } })).toBe(false);
  });
});

it("derives batch status from upload sealing and item states", () => {
  expect(getBatchState(false, ["failed"])).toBe("uploading");
  expect(getBatchState(true, ["duplicate", "retry_wait"])).toBe("processing");
  expect(getBatchState(true, ["duplicate", "succeeded"])).toBe("completed");
  expect(getBatchState(true, ["duplicate", "failed"])).toBe("partial_failure");
  expect(getBatchState(true, ["failed"])).toBe("failed");
});

it("adds optional Smart Actions data without invalidating existing event or lodging output", () => {
  for (const [category, keys] of [["event", ["startDateTime", "endDateTime"]], ["lodging", ["officialUrl", "bookingUrl"]]] as const) {
    const fields = Object.fromEntries(categoryFields[category].map((key) => [key, null]));
    const base = { title: "測試", summary: "" };
    expect(isAnalysisOutput({ ...base, extraction: { category, fields } })).toBe(true);
    expect(isAnalysisOutput({ ...base, extraction: { category, fields: { ...fields, ...Object.fromEntries(keys.map((key) => [key, null])) } } })).toBe(true);
    expect(isAnalysisOutput({ ...base, extraction: { category, fields: { ...fields, [keys[0]]: 5 } } })).toBe(false);
  }
});
