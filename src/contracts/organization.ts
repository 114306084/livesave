import { categoryFields, kindCategories, optionalActionFields, type AnalysisOutput, type PresetCategory } from "./analysis";

export const reviewReasons = ["category_unclear", "identity_missing", "important_field_unclear", "conflicting_dates", "source_unverified"] as const;
export type ReviewReason = (typeof reviewReasons)[number];

export const reviewReasonLabels: Record<ReviewReason, string> = {
  source_unverified: "AI 結果尚未對照原圖",
  category_unclear: "分類需要確認",
  identity_missing: "缺少可識別的名稱或主題",
  important_field_unclear: "重要欄位需要核對",
  conflicting_dates: "入住與退房日期順序有疑義",
};

const identity: Record<PresetCategory, readonly string[]> = {
  class_notes: ["course", "topic"], food: ["venue", "dish"], travel: ["destination", "place"],
  lodging: ["property"], event: ["eventName"], shopping: ["product"], other: ["notes"],
};

export const uncertain = /^(?:[?？—–-]+|n\/?a|未知|不詳|未辨識|無法辨識|不確定|待確認|未提供|無|unknown|unclear)$|(?:[?？]|可能是|疑似|無法確認|看不清)/iu;
const genericTitle = /^(?:截圖|圖片|未命名|其他|螢幕截圖|screenshot|untitled)(?:\s*\d+)?$/iu;
const genericVenue = /^(?:餐廳|餐館|食堂|店家|咖啡店|咖啡廳|小吃店|restaurant|caf[eé]|coffee shop)$/iu;
export const provisional = /暫定|未定|待定|待確認|尚未確定|未確定|不確定|預計|待公布|\b(?:tentative|provisional|tbd|tbc|unconfirmed|not (?:yet )?confirmed|to be (?:confirmed|announced)|subject to change)\b/iu;
const phonePrice = /請洽|電洽|致電|詢價|電話|\b(?:call|contact|phone|tel)\b|^\s*(?:\+\d{1,3}[\s-]+|0\d)[\d()\s-]{6,}\s*$|^0\d{3,}$|^\d{3}[- ]\d{3}[- ]\d{4}$/iu;
const months = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
const monthName = /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/iu;

export function validCalendarDate(year: number, month: number, day: number) {
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  return day <= [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
}

type CalendarDate = [year: number, month: number, day: number];

function dateCandidates(value: string): CalendarDate[] {
  // Use a leap year to check whether a date without a year could exist.
  const yearFirst = value.match(/^(\d{4})(?:[-/.]|年)(\d{1,2})(?:[-/.]|月)(\d{1,2})日?$/u);
  if (yearFirst) return [[Number(yearFirst[1]), Number(yearFirst[2]), Number(yearFirst[3])]];
  const numeric = value.match(/^(\d{1,2})(?:[-/.]|月)(\d{1,2})(?:[-/.](\d{4}))?日?$/u);
  if (numeric) {
    const [, first, second, year] = numeric;
    const candidates: CalendarDate[] = [[Number(year ?? 2000), Number(first), Number(second)]];
    if (!value.includes("月")) candidates.push([Number(year ?? 2000), Number(second), Number(first)]);
    return candidates;
  }
  const named = value.match(monthName);
  if (!named) return [];
  const remainder = value.replace(named[0], " ").trim();
  const number = remainder.match(/^(\d{1,2})(?:st|nd|rd|th)?(?:[\s,]+(\d{4}))?$/iu);
  if (!number) return [];
  return [[Number(number[2] ?? 2000), months.indexOf(named[0].slice(0, 3).toLowerCase()) + 1, Number(number[1])]];
}

function unambiguousDate(candidates: CalendarDate[]) {
  const valid = candidates.filter(([year, month, day]) => validCalendarDate(year, month, day));
  if (valid.length > 1 && valid[0][1] !== valid[1][1]) return null;
  return valid[0] ?? null;
}

function comparableDate(value: string | undefined) {
  if (!value || !/\d{4}/u.test(value) || provisional.test(value) || uncertain.test(value)) return null;
  const date = unambiguousDate(dateCandidates(value));
  if (!date) return null;
  const [year, month, day] = date;
  return year * 10_000 + month * 100 + day;
}

function uncertainDate(value: string) {
  if (provisional.test(value)) return true;
  if (/\b\d{1,2}([/.-])\d{1,2}\1\d{2}\b/u.test(value)) return true;
  const candidates = dateCandidates(value);
  if (candidates.length) return !unambiguousDate(candidates);
  const numericDates = value.matchAll(/(?<![\d/.])(?:\d{4}(?:[-/.]|年)\d{1,2}(?:[-/.]|月)\d{1,2}日?|\d{1,2}[-/.]\d{1,2}(?:[-/.]\d{4})?)(?![\d/.])/gu);
  for (const [date] of numericDates) {
    if (!unambiguousDate(dateCandidates(date))) return true;
  }
  return !/\d|[一二三四五六七八九十今明後]/u.test(value) && !monthName.test(value);
}
const dateFields = ["dateText", "deadlineText", "checkInText", "checkOutText"];

export function organizationReasons(output: AnalysisOutput, categoryChosen = false): ReviewReason[] {
  const { category } = output.extraction;
  const fields: Record<string, string | null> = output.extraction.fields;
  const field = (key: string) => fields[key]?.normalize("NFKC").trim();
  const reasons = new Set<ReviewReason>();
  const title = output.title.trim();
  if (!categoryChosen && (genericTitle.test(title) || uncertain.test(title) || (category === "other" && !fields.notes?.trim()))) {
    reasons.add("category_unclear");
  }
  if (!identity[category].some((key) => {
    const value = field(key);
    return value && !uncertain.test(value) && (key !== "venue" || !genericVenue.test(value));
  })) {
    reasons.add("identity_missing");
  }

  for (const key of [...identity[category], ...dateFields, "price", "address"]) {
    const value = field(key);
    if (value && (uncertain.test(value) ||
      (key === "venue" && genericVenue.test(value)) ||
      (dateFields.includes(key) && uncertainDate(value)) ||
      (key === "price" && (phonePrice.test(value) || !/\d|免費|免費入場|free|[一二三四五六七八九十百千萬零兩]/iu.test(value))))) {
      reasons.add("important_field_unclear");
    }
  }
  const url = fields.url?.trim();
  if (url && !URL.canParse(url.match(/^www\./i) ? `https://${url}` : url)) reasons.add("important_field_unclear");
  if (url && /^(?!https?:\/\/|www\.)/i.test(url)) reasons.add("important_field_unclear");

  const start = comparableDate(field("checkInText"));
  const end = comparableDate(field("checkOutText"));
  if (start !== null && end !== null && start >= end) reasons.add("conflicting_dates");
  return [...reasons];
}

export const categoryNames: Record<PresetCategory, string> = {
  class_notes: "課堂筆記", food: "美食", travel: "旅遊", lodging: "住宿",
  event: "活動／競賽", shopping: "想買商品", other: "其他",
};

export const cardHighlights: Record<PresetCategory, readonly string[]> = {
  class_notes: ["course", "topic"], food: ["venue", "dish", "price"],
  travel: ["destination", "place", "dateText"], lodging: ["property", "checkInText", "price"],
  event: ["eventName", "dateText", "deadlineText"], shopping: ["product", "brand", "price"],
  other: ["notes"],
};

// The current provider supplies no independently verified evidence of what is in the image.
export function preorganizationReasons(output: AnalysisOutput, categoryChosen = false) {
  return [...organizationReasons(output, categoryChosen), "source_unverified" as const];
}

/** Events always wait for a person, because a wrong date costs more than a wrong note. */
export function archivesWithoutReview(output: AnalysisOutput, categoryChosen = false) {
  return output.extraction.category !== "event" && organizationReasons(output, categoryChosen).length === 0;
}

export function isUnverified(card: { archive_method: string | null; human_reviewed_at: string | null }) {
  return card.archive_method === "automatic" && !card.human_reviewed_at;
}

type FieldValues = Record<string, unknown>;

const presetMarkers = {
  class_notes: "course", food: "venue", travel: "destination", lodging: "property", event: "eventName", shopping: "product",
} as const;

/** The preset whose fields a card holds. A custom category has none of its own, so the saved field names tell. */
export function fieldPreset(preset: string | null | undefined, fields: FieldValues): PresetCategory | null {
  if (preset) return preset as PresetCategory;
  const matches = (Object.keys(presetMarkers) as (keyof typeof presetMarkers)[]).filter((key) => presetMarkers[key] in fields);
  // A card moved between categories can hold several sets. The one with content wins.
  return matches.find((key) => hasText(fields[presetMarkers[key]])) ?? matches[0] ?? null;
}

function hasText(value: unknown) {
  return typeof value === "string" && value.trim().length > 0;
}

/** Splits the editable fields into those of the chosen category and content left from another one. */
export function editableFields(category: PresetCategory | null | undefined, saved: FieldValues, current: FieldValues = saved) {
  const known = [...new Set([...Object.keys(saved), ...Object.keys(current)])]
    .filter((key) => [saved[key], current[key]].every((value) => value == null || typeof value === "string"));
  if (!category) return { fields: known, leftover: [] };
  const optional: readonly string[] = (optionalActionFields as Partial<Record<PresetCategory, readonly string[]>>)[category] ?? [];
  const fields: string[] = [...categoryFields[category], ...optional.filter((key) => known.includes(key)),
    ...(kindCategories.some((key) => key === category) ? ["kind"] : [])];
  return {
    fields,
    leftover: known.filter((key) => !fields.includes(key) && (hasText(saved[key]) || hasText(current[key]))),
  };
}
