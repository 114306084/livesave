import type { kindCategories, PresetCategory } from "./analysis";
import { provisional, uncertain, validCalendarDate } from "./organization";

/** Finds where a card is, what kind of thing it is and how soon it expires, from what the screenshot already says. */
export type BrowseCard = {
  title: string; summary: string; preset: PresetCategory | null; fields: Record<string, unknown>; createdAt: string;
};

const places = [
  "台北", "新北", "基隆", "桃園", "新竹", "苗栗", "台中", "彰化", "南投", "雲林", "嘉義", "台南", "高雄", "屏東", "宜蘭", "花蓮", "台東", "澎湖", "金門", "馬祖",
  "東京", "大阪", "京都", "奈良", "神戶", "名古屋", "福岡", "北海道", "沖繩", "首爾", "釜山", "濟州", "曼谷", "清邁", "香港", "澳門", "新加坡", "上海",
];
const countries = ["日本", "韓國", "泰國", "越南", "美國", "英國", "法國"];

// Only names that belong to a single county. 信義區, 大安區 or 東區 exist in several, so they stay without one.
const districts: Record<string, string> = {
  台北: "松山區 士林區 北投區 內湖區 南港區 文山區 萬華區 西門町 陽明山",
  新北: "板橋區 三重區 中和區 永和區 新莊區 新店區 樹林區 鶯歌區 三峽區 淡水區 汐止區 瑞芳區 土城區 蘆洲區 林口區 深坑區 烏來區 貢寮區 九份 十分瀑布",
  桃園: "中壢區 大溪區 楊梅區 蘆竹區 龜山區 八德區 龍潭區 平鎮區",
  台中: "西屯區 南屯區 北屯區 豐原區 大甲區 沙鹿區 霧峰區 高美濕地",
  台南: "中西區 安平區 安南區 永康區 歸仁區 新營區 善化區",
  高雄: "楠梓區 左營區 鼓山區 三民區 鹽埕區 前金區 苓雅區 前鎮區 旗津區 小港區 鳳山區 岡山區 美濃區",
  南投: "日月潭 清境農場 合歡山", 嘉義: "阿里山", 屏東: "墾丁 小琉球", 宜蘭: "礁溪 羅東", 花蓮: "太魯閣", 台東: "綠島 蘭嶼",
};
const districtPlaces = Object.entries(districts).flatMap(([place, names]) => names.split(" ").map((name) => [name, place] as const));

type KindRules = readonly (readonly [kind: string, words: RegExp])[];
const kinds: Record<(typeof kindCategories)[number], KindRules> = {
  food: [
    ["咖啡廳", /咖啡|拿鐵|\bcaf[eé]\b|\bcoffee\b/iu],
    ["拉麵", /拉麵|沾麵|\bramen\b/iu],
    ["火鍋", /火鍋|鍋物|麻辣鍋|涮涮/u],
    ["燒肉", /燒肉|烤肉|串燒|燒鳥/u],
    ["日式", /壽司|生魚片|丼|居酒屋|定食|日式|日料/u],
    ["泰式", /泰式|打拋/u], ["韓式", /韓式|韓國料理/u],
    ["早午餐", /早午餐|早餐|\bbrunch\b/iu],
    ["甜點", /甜點|蛋糕|麵包|烘焙|冰淇淋|刨冰|剉冰|可頌|肉桂捲|司康|布丁|\b(?:bakery|dessert)\b/iu],
    ["飲料", /手搖|奶茶|茶飲|飲料/u],
    ["酒吧", /酒吧|調酒|餐酒館|\bbar\b/iu],
    ["西式", /牛排|義大利麵|披薩|漢堡|\b(?:pasta|pizza|steak|burger)\b/iu],
    ["小吃", /小吃|夜市|牛肉麵|牛肉湯|滷肉飯|水餃|鍋貼|便當|臭豆腐|蚵仔/u],
  ],
  travel: [
    ["展覽", /展覽|博物館|美術館|特展/u], ["老街", /老街/u], ["溫泉", /溫泉/u], ["樂園", /樂園|動物園|水族館/u],
    ["山林", /步道|登山|山屋|森林|瀑布|雲海|阿里山|合歡山/u], ["海邊", /海邊|沙灘|海灘|海岸|浮潛|衝浪|離島/u],
    ["行程", /行程|路線|一日遊|[二兩三四五]日遊|[二兩三四五]天/u],
  ],
  lodging: [["露營", /露營|營地|豪華帳/u], ["民宿", /民宿|\bb&b\b/iu], ["青旅", /青旅|青年旅|背包客|\bhostel\b/iu], ["飯店", /飯店|酒店|旅館|旅店|\b(?:hotel|resort)\b/iu]],
  event: [["演出", /演唱會|音樂祭|音樂會|演出|舞台劇|\b(?:concert|live)\b/iu], ["展覽", /展覽|特展|畫展/u], ["比賽", /競賽|比賽|黑客松|\bhackathon\b/iu], ["課程", /講座|工作坊|課程|營隊|說明會/u], ["市集", /市集/u]],
  shopping: [
    ["3C", /耳機|手機|筆電|相機|鍵盤|滑鼠|平板|充電|螢幕|喇叭/u], ["美妝", /口紅|唇|粉底|眼影|保養|香水|精華|防曬|面膜/u],
    ["衣物", /外套|上衣|褲|裙|洋裝|毛衣|襯衫|帽|襪|T恤/iu], ["包鞋", /包包|背包|後背包|托特|鞋|靴/u],
    ["居家", /杯|鍋|燈|椅|桌|收納|棉被|枕/u], ["書和文具", /書|筆記本|文具|貼紙|手帳/u],
  ],
};

export const noPlace = "沒寫縣市";
export const otherKind = "其他";

export function normalizeText(value: string) {
  return value.normalize("NFKC").replaceAll("臺", "台");
}

function text(value: unknown) {
  return typeof value === "string" ? normalizeText(value).trim() : "";
}

function firstNamed(value: string, names: readonly string[]) {
  let found: string | null = null;
  let position = Infinity;
  for (const name of names) {
    const index = value.indexOf(name);
    if (index >= 0 && index < position) { found = name; position = index; }
  }
  return found;
}

/** The city or county a card names, or null when it names none or names one that could be several. */
export function placeOf({ title, preset, fields }: BrowseCard): string | null {
  if (!preset || !["food", "travel", "lodging", "event"].includes(preset)) return null;
  // An address says where a shop is. Its name may mention somewhere else.
  const sources = ["address", "destination", "place", "venue", "property"].map((key) => text(fields[key]));
  for (const source of [...sources, normalizeText(title)]) {
    const place = firstNamed(source, places) ?? districtPlaces.find(([name]) => source.includes(name))?.[1]
      ?? (source.includes("連江") ? "馬祖" : firstNamed(source, countries));
    if (place) return place;
  }
  return null;
}

/** The kind the person wrote, or else a guess from the words on the card. */
export function kindOf({ title, summary, preset, fields }: BrowseCard): string | null {
  const rules = preset && (kinds as Partial<Record<PresetCategory, KindRules>>)[preset];
  if (!rules) return null;
  if (text(fields.kind)) return text(fields.kind);
  const sources = ["dish", "venue", "property", "place", "product", "eventName"].map((key) => text(fields[key]));
  for (const source of [...sources, normalizeText(title), normalizeText(summary)]) {
    const kind = rules.find(([, words]) => words.test(source))?.[0];
    if (kind) return kind;
  }
  return null;
}

const categoryWords: Record<string, PresetCategory> = {
  美食: "food", 好吃: "food", 餐廳: "food", 好吃的: "food", 旅遊: "travel", 景點: "travel", 住宿: "lodging",
  活動: "event", 想買: "shopping", 商品: "shopping", 筆記: "class_notes",
};
const kindRules = new Map(Object.values(kinds).flat().map(([kind, words]) => [kind, words]));

export type SearchPlan = { places: string[]; words: string[]; rest: string };

/** Splits a search such as 台南的美食 into a place, a category or kind, and text to look up in the database. */
export function planSearch(keyword: string): SearchPlan {
  const plan: SearchPlan = { places: [], words: [], rest: "" };
  const rest: string[] = [];
  for (const term of normalizeText(keyword).split(/\s+/u).filter(Boolean)) {
    const place = firstNamed(term, places);
    if (place) plan.places.push(place);
    const left = place ? term.replace(new RegExp(`${place}[市縣]?`, "u"), "").replace(/^的/u, "") : term;
    const word = [left, left.replace(/的$/u, "")].find((value) => Object.hasOwn(categoryWords, value) || kindRules.has(value));
    if (word) plan.words.push(word);
    else if (left && left !== "的") rest.push(place ? left.replace(/的$/u, "") : left);
  }
  plan.rest = rest.join(" ");
  return plan;
}

/** A card also matches when its text fits the word, so a café that sells cake is found under both kinds. */
export function matchesPlan(card: BrowseCard, plan: SearchPlan) {
  if (!plan.places.length && !plan.words.length) return true;
  const content = [card.title, card.summary, ...Object.values(card.fields)].map(text).join("\n");
  return plan.places.every((place) => content.includes(place) || placeOf(card) === place) &&
    plan.words.every((word) => content.includes(word) || categoryWords[word] === card.preset || kindOf(card) === word ||
      kindRules.get(word)?.test(content));
}

const day = 86_400_000;
const countdownDays = 60;

function datesIn(value: string, createdAt: number) {
  if (provisional.test(value) || uncertain.test(value)) return [];
  let year: number | null = null;
  return [...value.matchAll(/(?<![\d/.:])(?:(\d{4}|1\d\d)\s*[-/.年]\s*)?(\d{1,2})\s*[-/.月]\s*(\d{1,2})(?![\d/.:])/gu)].flatMap((match) => {
    const [month, date] = [Number(match[2]), Number(match[3])];
    // Taiwanese notices often count years from 1911.
    if (match[1]) year = Number(match[1]) + (match[1].length === 3 ? 1911 : 0);
    if (!validCalendarDate(year ?? 2000, month, date)) return [];
    if (year) return [Date.UTC(year, month - 1, date)];
    // Without a year, take the next such day after the card was saved.
    const saved = new Date(createdAt).getUTCFullYear();
    const next = Date.UTC(saved, month - 1, date);
    return [next >= createdAt - 7 * day ? next : Date.UTC(saved + 1, month - 1, date)];
  });
}

export type Countdown = { days: number; label: string; until: string };

/** Days left until an event closes or starts. Dates further away are left out: without a year they are often long past. */
export function countdown({ preset, fields, createdAt }: BrowseCard, now: Date): Countdown | null {
  if (preset !== "event") return null;
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const created = Date.parse(createdAt);
  for (const [key, label] of [["deadlineText", "截止還剩"], ["dateText", "活動還有"]] as const) {
    const dates = datesIn(text(fields[key]), created);
    const next = key === "deadlineText" ? dates.at(-1) : dates.find((date) => date >= today);
    if (next === undefined || next < today || next > today + countdownDays * day) continue;
    const date = new Date(next);
    return { days: (next - today) / day, label, until: `${date.getUTCMonth() + 1}/${date.getUTCDate()}` };
  }
  return null;
}
