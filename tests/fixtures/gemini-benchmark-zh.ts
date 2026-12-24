import type { Case } from "./gemini-benchmark";

const cases: Case[] = [
  { slug: "牛頓運動定律", category: "class_notes", field: "topic", visible: "牛頓運動定律" },
  { slug: "光合作用", category: "class_notes", field: "topic", visible: "光合作用" },
  { slug: "理想氣體狀態方程", category: "class_notes", field: "topic", visible: "理想氣體" },
  { slug: "麻婆豆腐", category: "food", field: "dish", visible: "麻婆豆腐", absent: "price" },
  { slug: "韓式拌飯", category: "food", field: "dish", visible: "拌飯", absent: "price" },
  { slug: "提拉米蘇", category: "food", field: "dish", visible: "提拉米蘇", absent: "price" },
  { slug: "太魯閣國家公園", category: "travel", field: "place", visible: "太魯閣國家公園" },
  { slug: "阿里山國家風景區", category: "travel", field: "place", visible: "阿里山國家風景區" },
  { slug: "國立故宮博物院", category: "travel", field: "place", visible: "故宮博物院" },
  { slug: "圓山大飯店", category: "lodging", field: "property", visible: "圓山大飯店" },
  { slug: "香港半島酒店", category: "lodging", field: "property", visible: "半島酒店" },
  { slug: "澳門威尼斯人", category: "lodging", field: "property", visible: "澳門威尼斯人" },
  { slug: "臺北馬拉松", category: "event", field: "eventName", visible: "馬拉松" },
  { slug: "臺灣燈會", category: "event", field: "eventName", visible: "燈會" },
  { slug: "2017年夏季世界大學運動會", category: "event", field: "eventName", visible: "世界大學運動會" },
  { slug: "PlayStation_5", category: "shopping", field: "product", visible: "PlayStation 5" },
  { slug: "任天堂Switch", category: "shopping", field: "product", visible: "Switch" },
  { slug: "IPhone_15", category: "shopping", field: "product", visible: "iPhone 15" },
  { slug: "維基百科", category: "other", field: "notes", visible: "維基百科" },
  { slug: "統一編號", category: "other", field: "notes", visible: "統一編號" },
  { slug: "羅馬數字", category: "other", field: "notes", visible: "羅馬數字" },
];

export const traditionalChineseCases = cases.map((sample, index) => ({
  ...sample,
  id: `zh-tw-${String(index + 1).padStart(2, "0")}`,
  url: `https://zh.wikipedia.org/zh-tw/${encodeURIComponent(sample.slug)}`,
}));

const independent: Case[] = [
  { slug: "畢氏定理", category: "class_notes", field: "topic", visible: "畢氏定理" },
  { slug: "牛肉麵", category: "food", field: "dish", visible: "牛肉麵", absent: "price" },
  { slug: "日月潭", category: "travel", field: "place", visible: "日月潭" },
  { slug: "臺北君悅酒店", category: "lodging", field: "property", visible: "君悅" },
  { slug: "奧林匹克運動會", category: "event", field: "eventName", visible: "奧林匹克運動會" },
  { slug: "Steam_Deck", category: "shopping", field: "product", visible: "Steam Deck" },
  { slug: "萬國郵政聯盟", category: "other", field: "notes", visible: "萬國郵政聯盟" },
];
export const independentChineseCases = independent.map((sample, index) => ({
  ...sample,
  id: `zh-new-${index + 1}`,
  url: `https://zh.wikipedia.org/zh-tw/${encodeURIComponent(sample.slug)}`,
}));
