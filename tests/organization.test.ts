import { expect, it } from "vitest";
import { organizationReasons } from "../src/contracts/organization";

it("archives identifiable extraction despite optional null values", () => {
  expect(organizationReasons({ title: "拿鐵", summary: "", extraction: {
    category: "food", fields: { venue: null, dish: "拿鐵", price: null, address: null, url: null },
  } })).toEqual([]);
});

it("separates missing identity, ambiguous values and conflicting dates", () => {
  expect(organizationReasons({ title: "截圖", summary: "", extraction: {
    category: "other", fields: { notes: null },
  } })).toEqual(["category_unclear", "identity_missing"]);
  expect(organizationReasons({ title: "海景飯店", summary: "", extraction: {
    category: "lodging", fields: {
      property: "海景飯店", address: null, price: "可能是 3000", url: null,
      checkInText: "2026-12-11", checkOutText: "2026-12-10",
    },
  } })).toEqual(["important_field_unclear", "conflicting_dates"]);
});
