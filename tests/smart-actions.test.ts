import { expect, it } from "vitest";
import { calendarFile, calendarUrl, smartActions, type ActionCard } from "../src/contracts/smart-actions";
const card = (category: ActionCard["category"], fields: ActionCard["fields"]): ActionCard => ({ id: "card", category, fields, imageIds: ["original"] });

const queries = (category: ActionCard["category"], fields: ActionCard["fields"]) => smartActions(card(category, fields)).map((action) => {
  if (action.kind === "calendar") throw Error("expected a link");
  const params = new URL(action.url).searchParams;
  return [action.label, params.get("query") ?? params.get("q") ?? params.get("keyword")];
});

it("offers searches when the screenshot has a name but no link", () => {
  expect(queries("food", { venue: "同名咖啡", address: "信義區" })).toEqual([
    ["在 Google Maps 搜尋（請核對地點）", "同名咖啡 信義區"], ["搜尋菜單與訂位", "同名咖啡 信義區 菜單 訂位"],
  ]);
  expect(queries("travel", { destination: "阿里山", place: "奮起湖" })[0]).toEqual(["在 Google Maps 搜尋（請核對地點）", "奮起湖 阿里山"]);
  expect(queries("travel", { destination: "阿里山" })[0][1]).toBe("阿里山");
  expect(queries("lodging", { property: "曉宅山" }).map(([label]) => label)).toEqual(["在 Google Maps 搜尋（請核對地點）", "搜尋訂房", "搜尋官方網站"]);
  expect(queries("shopping", { product: "兒童相機", brand: "TOPSON", seller: "蝦皮直營" })).toEqual([
    ["在蝦皮搜尋", "TOPSON 兒童相機"], ["搜尋商品", "TOPSON 兒童相機"],
  ]);
  expect(queries("shopping", { product: "Calypso 遮瑕膏", brand: "calypso" })).toEqual([["搜尋商品", "Calypso 遮瑕膏"]]);
  expect(smartActions(card("shopping", { product: null, brand: "TOPSON" }))).toEqual([]);
  expect(smartActions(card("food", { venue: "同名咖啡", url: "https://cafe.example.com/menu" })))
    .toContainEqual(expect.objectContaining({ kind: "website", source: "screenshot", needsConfirmation: true }));
});

it("marks a street address as precise and preserves source", () => {
  expect(smartActions(card("food", { venue: "疑似同名咖啡", address: "台北市中山路12號" }))).toEqual([]);
  const [result] = smartActions(card("food", { venue: "同名咖啡 & 茶", address: "台北市中山路12號" }));
  expect(result).toMatchObject({ kind: "maps", source: "generated", imageIds: ["original"] });
  if (result.kind !== "maps") throw Error("expected map");
  expect(new URL(result.url).searchParams.get("query")).toBe("同名咖啡 & 茶 台北市中山路12號");
  const url = "https://www.google.com/maps/place/Cafe/";
  expect(smartActions(card("food", { url }))).toMatchObject([{ source: "screenshot", url }]);
});

it.each(["javascript:alert(1)", "http://www.google.com/maps/place/no", "https://google.com.evil.com/maps/place/no",
  "https://www.google.com@evil.com/maps/place/no", "https://www.google.com/maps/place/no?redirect=https://evil.com",
  "https://maps.app.goo.gl/abc?next=external"])("rejects misleading maps URLs %s", (url) => {
  expect(smartActions(card("travel", { url }))).toEqual([]);
});

it("keeps lodging websites and booking sources distinct and avoids guessing unnamed hotels", () => {
  expect(smartActions(card("lodging", { property: "未知", url: "https://127.0.0.1/admin" }))).toEqual([]);
  expect(smartActions(card("lodging", { property: "曙光旅館", officialUrl: "https://stay.example.com/",
    bookingUrl: "https://www.booking.com/hotel/tw/sunrise.html" }))).toMatchObject([
    { kind: "booking", source: "screenshot" }, { kind: "maps", source: "generated" }, { kind: "website", needsConfirmation: true },
    { kind: "search", source: "generated" },
  ]);
});

it("checks complete dates and offsets, distinguishes registration deadline, and serializes safely", () => {
  for (const dateText of ["11/30 上午九點", "2026-11-30", "2026-02-30T10:00+08:00", "2026-11-30T10:00"]) {
    expect(smartActions(card("event", { eventName: "活動測驗", dateText }))).toMatchObject([{ needsConfirmation: true, event: null }]);
  }
  const [action] = smartActions(card("event", {
    eventName: "活動測驗, 主場", dateText: "原始活動時間", deadlineText: "11/25\nATTENDEE:someone",
    startDateTime: "2026-11-30T09:00+08:00", endDateTime: "2026-11-29T19:00-07:00",
  }));
  if (action.kind !== "calendar" || !action.event) throw Error("expected calendar");
  expect(action.event.end).toBe("2026-11-30T02:00:00.000Z");
  expect(new URL(calendarUrl(action.event)!).searchParams.get("dates")).toBe("20261130T010000Z/20261130T020000Z");
  const ics = calendarFile(action.event, "card");
  expect(ics).toContain("SUMMARY:活動測驗\\, 主場");
  expect(ics).not.toContain("\r\nATTENDEE:");
  expect(calendarFile({ ...action.event, allDay: true, start: "2026-12-31", end: null }, "card"))
    .toContain("DTEND;VALUE=DATE:20270101");
  expect(calendarUrl({ ...action.event, end: null })).toBeNull();
});
