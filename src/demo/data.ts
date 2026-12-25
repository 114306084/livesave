import type { PresetCategory } from "@/contracts/analysis";
import type { ReviewReason } from "@/contracts/organization";
import type { Motif } from "./picture";

/** Made-up cards for the public demo. No shop, event or address here is real. */
export type DemoCard = {
  id: string; title: string; summary: string; category_id: string; extracted_fields: Record<string, unknown>;
  state: "draft" | "confirmed"; created_at: string; origin_job_id: null; review_reasons: ReviewReason[];
  archive_method: "automatic" | "manual" | null; human_reviewed_at: string | null; merged_into_id: null; merged_archive: false;
};
export type DemoImage = { id: string; object_path: string; created_at: string; motif: Motif; title: string; lines: string[] };
export type DemoTables = {
  categories: { id: string; name: string; preset_key: PresetCategory | null }[];
  collections: { id: string; name: string }[];
  cards: DemoCard[];
  images: DemoImage[];
  card_images: { card_id: string; image_id: string }[];
  card_collections: { card_id: string; collection_id: string }[];
};

const categories: [PresetCategory, string][] = [
  ["food", "美食"], ["travel", "旅遊"], ["lodging", "住宿"], ["event", "活動"], ["shopping", "購物"], ["class_notes", "課堂筆記"], ["other", "其他"],
];

type Sample = {
  preset: PresetCategory; motif: Motif; title: string; summary: string; fields: Record<string, string | null>;
  draft?: ReviewReason[]; unverified?: boolean; collections?: string[];
};

function samples(day: (offset: number) => string): Sample[] {
  return [
    { preset: "event", motif: "stage", title: "校園黑客松報名", summary: "兩天一夜，三到五人一隊，自備筆電。",
      fields: { eventName: "校園黑客松報名", organizer: "示範大學資訊社", dateText: day(26), deadlineText: day(9), address: "台北市文山區示範路 64 號", price: "免費", url: null, extraInfo: "提供晚餐" } },
    { preset: "food", motif: "ramen", title: "山月拉麵", summary: "雞白湯底，假日要排隊。", unverified: true, collections: ["trip"],
      fields: { venue: "山月拉麵", dish: "雞白湯拉麵", address: "台南市中西區示範路 12 號", price: "240 元", url: null, extraInfo: null } },
    { preset: "food", motif: "coffee", title: "慢慢咖啡", summary: "有插座，不限時，適合讀書。", collections: ["study"],
      fields: { venue: "慢慢咖啡", dish: "燕麥拿鐵", address: "台北市文山區示範街 8 號", price: "150 元", url: null, extraInfo: "週二公休" } },
    { preset: "food", motif: "cake", title: "午後甜點室", summary: "季節水果塔，內用低消一份甜點。", collections: ["trip"],
      fields: { venue: "午後甜點室", dish: "草莓塔", address: "台南市東區示範巷 3 號", price: "180 元", url: null, extraInfo: null } },
    { preset: "food", motif: "ramen", title: "巷口牛肉湯", summary: "早上六點開始賣，賣完為止。", collections: ["trip"],
      fields: { venue: "巷口牛肉湯", dish: "牛肉湯", address: "台南市安平區示範路 77 號", price: "160 元", url: null, extraInfo: null } },
    { preset: "travel", motif: "mountain", title: "阿里山看雲海", summary: "清晨出發看日出，早晚溫差大。",
      fields: { destination: "嘉義", place: "阿里山", address: null, dateText: null, url: null, extraInfo: "帶外套" } },
    { preset: "travel", motif: "sea", title: "台南老街散步路線", summary: "上午看古蹟，下午到海邊看夕陽。", collections: ["trip"],
      fields: { destination: "台南", place: "安平老街", address: null, dateText: null, url: null, extraInfo: null } },
    { preset: "lodging", motif: "house", title: "小巷民宿", summary: "雙人房，走路五分鐘到老街。", unverified: true, collections: ["trip"],
      fields: { property: "小巷民宿", address: "台南市中西區示範街 21 號", checkInText: null, checkOutText: null, price: "每晚 1,880 元", url: null, extraInfo: "含早餐" } },
    { preset: "shopping", motif: "headphones", title: "降噪耳機", summary: "想等特價再買，先比較續航。",
      fields: { product: "無線降噪耳機", brand: "示範牌", seller: null, price: "3,290 元", url: null } },
    { preset: "shopping", motif: "bag", title: "帆布後背包", summary: "可放 14 吋筆電。",
      fields: { product: "帆布後背包", brand: null, seller: "示範商店", price: "980 元", url: null } },
    { preset: "class_notes", motif: "notes", title: "二元搜尋樹的刪除", summary: "兩個子節點時，用右子樹的最小值取代。", collections: ["study"],
      fields: { course: "資料結構", topic: "二元搜尋樹", notes: "沒有子節點：直接刪除\n一個子節點：接上子節點\n兩個子節點：找中序後繼者取代" } },
    { preset: "event", motif: "stage", title: "期末音樂會", summary: "弦樂與爵士，日期只寫了月和日。", draft: ["important_field_unclear"],
      fields: { eventName: "期末音樂會", organizer: "示範大學音樂社", dateText: day(18).replace(/^\d+\//, ""), deadlineText: null, address: "台北市大安區示範路 1 號", price: "100 元", url: null, extraInfo: null } },
    { preset: "food", motif: "coffee", title: "湖畔早午餐", summary: "截圖沒有拍到店名和地址。", draft: ["important_field_unclear"],
      fields: { venue: null, dish: "班尼迪克蛋", address: null, price: "320 元", url: null, extraInfo: null } },
  ];
}

export function demoTables(now = new Date()): DemoTables {
  const day = (offset: number) => {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
    return `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}`;
  };
  const tables: DemoTables = {
    categories: categories.map(([key, name]) => ({ id: key, name, preset_key: key })),
    collections: [{ id: "study", name: "讀書用" }, { id: "trip", name: "台南兩天一夜" }],
    cards: [], images: [], card_images: [], card_collections: [],
  };
  samples(day).forEach((sample, index) => {
    const id = `demo-${index + 1}`;
    const created_at = new Date(now.getTime() - (index + 1) * 3_600_000).toISOString();
    tables.cards.push({
      id, title: sample.title, summary: sample.summary, category_id: sample.preset, extracted_fields: sample.fields,
      state: sample.draft ? "draft" : "confirmed", created_at, origin_job_id: null, review_reasons: sample.draft ?? [],
      archive_method: sample.unverified ? "automatic" : sample.draft ? null : "manual",
      human_reviewed_at: sample.unverified || sample.draft ? null : created_at, merged_into_id: null, merged_archive: false,
    });
    const lines = [sample.summary, ...Object.values(sample.fields).filter((value): value is string => value !== null && value !== sample.title)]
      .flatMap((value) => value.split("\n"));
    tables.images.push({ id: `image-${id}`, object_path: `image-${id}`, created_at, motif: sample.motif, title: sample.title, lines });
    tables.card_images.push({ card_id: id, image_id: `image-${id}` });
    for (const collection_id of sample.collections ?? []) tables.card_collections.push({ card_id: id, collection_id });
  });
  return tables;
}
