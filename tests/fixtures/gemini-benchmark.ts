import type { PresetCategory } from "../../src/contracts/analysis";

export type Case = {
  slug: string;
  category: PresetCategory;
  field: string;
  visible: string;
  absent?: string;
};

// Public source snapshots; the gold field must be visible in the captured area.
const cases: Case[] = [
  { slug: "Newton%27s_laws_of_motion", category: "class_notes", field: "topic", visible: "Newton's laws of motion" },
  { slug: "Photosynthesis", category: "class_notes", field: "topic", visible: "Photosynthesis" },
  { slug: "Ideal_gas_law", category: "class_notes", field: "topic", visible: "Ideal gas law" },
  { slug: "Mapo_tofu", category: "food", field: "dish", visible: "Mapo tofu", absent: "price" },
  { slug: "Bibimbap", category: "food", field: "dish", visible: "Bibimbap", absent: "price" },
  { slug: "Tiramisu", category: "food", field: "dish", visible: "Tiramisu", absent: "price" },
  { slug: "Grand_Canyon_National_Park", category: "travel", field: "place", visible: "Grand Canyon National Park" },
  { slug: "Eiffel_Tower", category: "travel", field: "place", visible: "Eiffel Tower" },
  { slug: "Yosemite_National_Park", category: "travel", field: "place", visible: "Yosemite National Park" },
  { slug: "The_Plaza_Hotel", category: "lodging", field: "property", visible: "Plaza Hotel" },
  { slug: "Fairmont_Banff_Springs", category: "lodging", field: "property", visible: "Banff Springs" },
  { slug: "Marina_Bay_Sands", category: "lodging", field: "property", visible: "Marina Bay Sands" },
  { slug: "2024_Summer_Olympics", category: "event", field: "eventName", visible: "2024 Summer Olympics" },
  { slug: "2022_FIFA_World_Cup", category: "event", field: "eventName", visible: "2022 FIFA World Cup" },
  { slug: "2023_Rugby_World_Cup", category: "event", field: "eventName", visible: "2023 Rugby World Cup" },
  { slug: "PlayStation_5", category: "shopping", field: "product", visible: "PlayStation 5" },
  { slug: "Nintendo_Switch", category: "shopping", field: "product", visible: "Nintendo Switch" },
  { slug: "MacBook_Air", category: "shopping", field: "product", visible: "MacBook Air" },
  { slug: "ISO_8601", category: "other", field: "notes", visible: "ISO 8601" },
  { slug: "Portable_Network_Graphics", category: "other", field: "notes", visible: "PNG" },
  { slug: "World_Wide_Web_Consortium", category: "other", field: "notes", visible: "World Wide Web Consortium" },
];

export const benchmarkCases = cases.map((sample, index) => ({
  ...sample,
  id: `public-${String(index + 1).padStart(2, "0")}`,
  url: `https://en.wikipedia.org/wiki/${sample.slug}`,
}));
