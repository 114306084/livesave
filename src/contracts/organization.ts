import type { AnalysisOutput, PresetCategory } from "./analysis";

export const reviewReasons = ["category_unclear", "identity_missing", "important_field_unclear", "conflicting_dates"] as const;
export type ReviewReason = (typeof reviewReasons)[number];

export const reviewReasonLabels: Record<ReviewReason, string> = {
  category_unclear: "分類需要確認",
  identity_missing: "缺少可識別的名稱或主題",
  important_field_unclear: "重要欄位需要核對",
  conflicting_dates: "入住與退房日期順序有疑義",
};

const identity: Record<PresetCategory, readonly string[]> = {
  class_notes: ["course", "topic"], food: ["venue", "dish"], travel: ["destination", "place"],
  lodging: ["property"], event: ["eventName"], shopping: ["product"], other: ["notes"],
};

const uncertain = /^(?:[?？—–-]+|n\/?a|未知|不詳|未辨識|無法辨識|不確定|待確認|未提供|無|unknown|unclear)$|(?:[?？]|可能是|疑似|無法確認|看不清)/iu;
const genericTitle = /^(?:截圖|圖片|未命名|其他|螢幕截圖|screenshot|untitled)(?:\s*\d+)?$/iu;
const fullDate = /^\d{4}-\d{2}-\d{2}$/;
const dateFields = ["dateText", "deadlineText", "checkInText", "checkOutText"];

export function organizationReasons(output: AnalysisOutput): ReviewReason[] {
  const { category } = output.extraction;
  const fields: Record<string, string | null> = output.extraction.fields;
  const reasons = new Set<ReviewReason>();
  const title = output.title.trim();
  if (genericTitle.test(title) || uncertain.test(title) || (category === "other" && !fields.notes?.trim())) {
    reasons.add("category_unclear");
  }
  if (!identity[category].some((key) => fields[key]?.trim() && !uncertain.test(fields[key]!.trim()))) {
    reasons.add("identity_missing");
  }

  for (const key of [...identity[category], ...dateFields, "price", "address"]) {
    const value = fields[key]?.trim();
    if (value && (uncertain.test(value) ||
      (dateFields.includes(key) && !/\d|[一二三四五六七八九十今明後]|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/iu.test(value)) ||
      (key === "price" && !/\d|免費|免費入場|free|[一二三四五六七八九十百千萬零兩]/iu.test(value)))) {
      reasons.add("important_field_unclear");
    }
  }
  const url = fields.url?.trim();
  if (url && !URL.canParse(url.match(/^www\./i) ? `https://${url}` : url)) reasons.add("important_field_unclear");
  if (url && /^(?!https?:\/\/|www\.)/i.test(url)) reasons.add("important_field_unclear");

  const start = fields.checkInText?.trim();
  const end = fields.checkOutText?.trim();
  if (start && end && fullDate.test(start) && fullDate.test(end) && start >= end) reasons.add("conflicting_dates");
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
