import { describe, expect, it } from "vitest";
import type { PresetCategory } from "../src/contracts/analysis";
import { countdown, kindOf, matchesPlan, placeOf, planSearch, type BrowseCard } from "../src/contracts/browse";
import { tileSizes } from "../src/components/home-tiles";
import { focusOf } from "../src/components/photo-focus";
import { layOutTiles } from "../src/components/tile-layout";

const card = (preset: PresetCategory, title: string, fields: Record<string, unknown> = {}, createdAt = "2026-12-24T03:00:00Z"): BrowseCard =>
  ({ preset, title, summary: "", fields, createdAt });

describe("places and kinds", () => {
  it.each([
    ["臺北市大安區 101 號", "台北"], ["台南市中西區", "台南"], ["左營區博愛路", "高雄"], ["九份老街", "新北"], ["高雄市三民區台中路", "高雄"],
    ["信義區", null], ["大安區", null], ["東區", null], ["", null], [null, null], ["日本", "日本"], ["日本京都", "京都"],
  ])("reads the place from %s", (address, place) => {
    expect(placeOf(card("food", "店", { address }))).toBe(place);
  });

  it("trusts the address over a shop name and ignores categories without places", () => {
    expect(placeOf(card("food", "台南擔仔麵", { address: "台北市", venue: "台南擔仔麵" }))).toBe("台北");
    expect(placeOf(card("food", "台南必吃"))).toBe("台南");
    expect(placeOf(card("shopping", "台南帆布包"))).toBeNull();
  });

  it("prefers the kind the person wrote and leaves unknown ones open", () => {
    expect(kindOf(card("food", "小日子咖啡"))).toBe("咖啡廳");
    expect(kindOf(card("food", "小日子咖啡", { kind: " 甜點 " }))).toBe("甜點");
    expect(kindOf(card("food", "阿明"))).toBeNull();
    expect(kindOf(card("class_notes", "咖啡因筆記"))).toBeNull();
  });
});

describe("search", () => {
  const cafe = card("food", "小日子咖啡", { address: "臺北市大安區" });
  const soup = card("food", "阿村牛肉湯", { address: "台南市中西區" });
  const trip = card("travel", "台南兩天一夜", { destination: "台南" });
  const found = (keyword: string) => [cafe, soup, trip].filter((item) => matchesPlan(item, planSearch(keyword))).map(({ title }) => title);

  it("understands a place with a category or kind", () => {
    expect(found("台南的美食")).toEqual(["阿村牛肉湯"]);
    expect(found("臺北咖啡廳")).toEqual(["小日子咖啡"]);
    expect(found("台北市 咖啡廳")).toEqual(["小日子咖啡"]);
    expect(found("台北好吃的")).toEqual(["小日子咖啡"]);
    expect(found("好吃的台南")).toEqual(["阿村牛肉湯"]);
    expect(matchesPlan({ ...cafe, summary: "蛋糕也好吃" }, planSearch("台北甜點"))).toBe(true);
    expect(found("台南")).toEqual(["阿村牛肉湯", "台南兩天一夜"]);
  });

  it("leaves everything else to the text search", () => {
    expect(planSearch("台南的牛肉湯")).toEqual({ places: ["台南"], words: [], rest: "牛肉湯" });
    expect(planSearch("我的筆記 100%")).toEqual({ places: [], words: [], rest: "我的筆記 100%" });
  });
});

describe("countdown", () => {
  const now = new Date(2026, 11, 24, 23, 30);
  const left = (deadlineText: string | null, dateText: string | null = null, createdAt?: string) =>
    countdown(card("event", "活動", { deadlineText, dateText }, createdAt), now);

  it("counts to the deadline, then to the day itself", () => {
    expect(left("早鳥票到 1/15 23:59", "2/1")).toEqual({ days: 22, label: "截止還剩", until: "1/15" });
    expect(left("12/20", "2027年1月3日")).toEqual({ days: 10, label: "活動還有", until: "1/3" });
    expect(left("2026/12/24")?.days).toBe(0);
    expect(left("115年 11/8 (日) 至 11/15", "Part1 115年12月28日 (一)；Part2 116年1月21日")?.until).toBe("12/28");
    expect(left("116年1月5日")?.days).toBe(12);
    expect(left("114年12月28日")).toBeNull();
    expect(left("1/10-1/15")?.until).toBe("1/15");
    expect(left(null, "2026/12/1-12/31")?.until).toBe("12/31");
  });

  it("stays quiet about past, unclear and faraway dates", () => {
    for (const value of ["11/25", "2025/1/15", "2027/6/1", "1/15 暫定", "2/30", "下週", "114/1/15"]) expect(left(value)).toBeNull();
    // The day has passed since the card was saved, so it must not roll over to next year.
    expect(left("1/3", null, "2026-01-01T00:00:00Z")).toBeNull();
    expect(countdown(card("travel", "旅行", { dateText: "1/3" }), now)).toBeNull();
  });
});

describe("home board", () => {
  const ids = Object.keys(tileSizes);
  it.each(["phone", "desktop"] as const)("fills the %s board for every mix of categories", (screen) => {
    const columns = screen === "phone" ? 2 : 4;
    for (let mix = 1; mix < 2 ** ids.length; mix += 1) {
      for (const custom of [0, 1, 2]) {
        const tiles = [...ids.filter((_, index) => mix & 2 ** index), ...Array<string>(custom).fill("custom")]
          .map((id, index) => ({ id: `${id}${index}`, ...(tileSizes[id] ?? tileSizes.other)[screen] }));
        const board = layOutTiles(tiles, columns);
        const cells = board.flatMap(({ column, row, width, height }) =>
          Array.from({ length: width * height }, (_, index) => `${column + index % width},${row + Math.floor(index / width)}`));
        const rows = Math.max(...board.map(({ row, height }) => row + height));
        if (new Set(cells).size !== cells.length || cells.length !== rows * columns) throw new Error(`Gap or overlap: ${tiles.map(({ id }) => id)}`);
      }
    }
  });
});

describe("photo focus", () => {
  const picture = (rows: string) => [...rows].flatMap((row) =>
    Array.from({ length: 10 }, () => row === "p" ? [180, 90, 40, 255] : [255, 255, 255, 255]).flat());

  it("moves the frame to the photo of a post and reports plain text", () => {
    expect(focusOf(picture("....pppp.."), 10, 10, 4)).toEqual({ position: 4 / 6, hasPhoto: true });
    expect(focusOf(picture(".........."), 10, 10, 4).hasPhoto).toBe(false);
    expect(focusOf(picture("pp"), 10, 2, 8)).toEqual({ position: 0.5, hasPhoto: true });
  });
});
