import type { PresetCategory } from "./analysis";

type Origin = "screenshot" | "generated" | "validated";
type ActionBase = { label: string; source: Origin; imageIds: string[]; needsConfirmation: boolean };
export type SmartAction = ActionBase & (
  | { kind: "maps" | "search" | "booking" | "website"; url: string }
  | { kind: "calendar"; event: CalendarEvent | null }
);
export type CalendarEvent = {
  title: string; start: string; end: string | null; allDay: boolean;
  location: string | null; originalDate: string | null; deadline: string | null;
};
export type ActionCard = { id: string; category: PresetCategory | null; fields: Record<string, unknown>; imageIds: string[] };

export function field(fields: ActionCard["fields"], key: string) {
  const value = fields[key];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function named(value: string | null) {
  return value && value.length <= 160 &&
    !/^(?:未知|未命名|不詳|其他|截圖|店家|餐廳|景點|飯店|住宿|旅館|活動|unknown|hotel|restaurant|n\/?a)$/iu.test(value) &&
    !/[?？]|可能是|疑似|不確定|待確認|https?:\/\//iu.test(value) ? value : null;
}

function address(value: string | null) {
  return named(value) && /(?:[0-9].*(?:號|路|街|巷)|(?:號|路|街|巷).*[0-9]|\b\d+\s+\S.*\b(?:street|st|road|rd|avenue|ave|blvd|lane|ln|way)\b)/iu.test(value!)
    ? value : null;
}

function externalUrl(value: string | null) {
  if (!value || value.length > 2048 || !/^https:\/\//i.test(value) || /[\u0000-\u0020\u007f\\]/u.test(value)) return null;
  try {
    const url = new URL(value);
    if (url.username || url.password || url.port || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/i.test(url.hostname) ||
      /\.(?:localhost|local|internal|test|invalid|example|onion)$/i.test(url.hostname)) return null;
    return url;
  } catch {
    return null;
  }
}

function mapsUrl(url: URL) {
  if (url.hostname === "maps.app.goo.gl") return /^\/[a-z0-9]+\/?$/i.test(url.pathname) && !url.search && !url.hash;
  if (url.hostname === "goo.gl") return /^\/maps\/[a-z0-9]+\/?$/i.test(url.pathname) && !url.search && !url.hash;
  if (!["www.google.com", "google.com", "maps.google.com"].includes(url.hostname)) return false;
  if ([...url.searchParams.keys()].some((key) => /^(?:url|redirect|redirect_uri|continue|next|dest|destination_url|qurl)$/i.test(key))) return false;
  return /^\/maps\/(?:place|search|@)(?:[\/,]|$)/.test(url.pathname) ||
    ((url.pathname === "/maps" || (url.hostname === "maps.google.com" && url.pathname === "/")) && !!url.searchParams.get("q"));
}

function provider(host: string) {
  return [["booking.com", "Booking.com"], ["agoda.com", "Agoda"], ["expedia.com", "Expedia"], ["hotels.com", "Hotels.com"]]
    .find(([domain]) => host === domain || host === `www.${domain}` || host === `m.${domain}`)?.[1];
}

function withQuery(base: string, params: Record<string, string>) {
  const url = new URL(base);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url.href;
}

export function smartActions(card: ActionCard): SmartAction[] {
  const { category, fields, imageIds } = card;
  if (category === "event") {
    const title = named(field(fields, "eventName"));
    const originalDate = field(fields, "dateText");
    const start = explicitInstant(field(fields, "startDateTime") ?? originalDate);
    const rawEnd = field(fields, "endDateTime");
    const end = explicitInstant(rawEnd);
    const event = title && start && (!rawEnd || (end && end > start))
      ? { title, start, end, allDay: false, location: field(fields, "address"), originalDate, deadline: field(fields, "deadlineText") }
      : null;
    return [{ kind: "calendar", label: event ? "加入行事曆" : "確認活動日期", source: event ? "validated" : "screenshot", needsConfirmation: !event, imageIds, event }];
  }
  if (category !== "food" && category !== "travel" && category !== "lodging" && category !== "shopping") return [];
  const nameKeys = { food: ["venue"], travel: ["place", "destination"], lodging: ["property"], shopping: ["product"] }[category];
  const name = named(nameKeys.map((key) => field(fields, key)).find(Boolean) ?? null);
  // A district alone still narrows a search, but only a street address identifies one branch.
  const area = named(field(fields, "address")) ??
    (category === "travel" && field(fields, "destination") !== name ? named(field(fields, "destination")) : null);
  const exact = address(field(fields, "address"));
  const actions: SmartAction[] = [];
  const urls = [...new Set(["url", "officialUrl", "bookingUrl"].map((key) => field(fields, key)).filter(Boolean))];
  const extracted = urls.flatMap((raw) => {
    const url = externalUrl(raw);
    return url && raw ? [{ url, raw }] : [];
  });
  const map = extracted.find(({ url }) => mapsUrl(url));
  if (map) actions.push({ kind: "maps", label: "擷取的 Google Maps 連結", url: map.raw, source: "screenshot", needsConfirmation: false, imageIds });
  else if (name && category !== "shopping") {
    const url = withQuery("https://www.google.com/maps/search/", { api: "1", query: [name, area].filter(Boolean).join(" ") });
    const label = exact ? "在 Google Maps 搜尋" : "在 Google Maps 搜尋（請核對地點）";
    if (url.length <= 2048) actions.push({ kind: "maps", label, url, source: "generated", needsConfirmation: false, imageIds });
  }
  let hasBooking = false;
  for (const { url, raw } of extracted) {
    // A Google-looking address that is not a plain map link may be a redirect or a lookalike.
    if (mapsUrl(url) || /(?:^|\.)(?:google|goo)\./i.test(url.hostname)) continue;
    const platform = category === "lodging" && provider(url.hostname);
    if (platform && /^\/(?:hotel|[a-z]{2}(?:-[a-z]{2})?\/hotel|[^/]+\/hotel|[^/]+\/[^/]+\/hotel)(?:\/|$)/i.test(url.pathname)) {
      actions.unshift({ kind: "booking", label: `擷取的 ${platform} 訂房連結`, url: raw, source: "screenshot", needsConfirmation: false, imageIds });
      hasBooking = true;
    } else {
      actions.push({ kind: "website", label: `查看擷取網址 · ${url.hostname}`, url: raw, source: "screenshot", needsConfirmation: true, imageIds });
    }
  }
  if (name) {
    const link = (label: string, url: string) => {
      if (url.length <= 2048) actions.push({ kind: "search", label, url, source: "generated", needsConfirmation: false, imageIds });
    };
    const search = (label: string, ...terms: (string | null)[]) =>
      link(label, withQuery("https://www.google.com/search", { q: terms.filter(Boolean).join(" ") }));
    if (category === "food") search("搜尋菜單與訂位", name, area, "菜單 訂位");
    if (category === "travel") search("搜尋旅遊資訊", name, area, "旅遊");
    if (category === "lodging") {
      if (!hasBooking) search("搜尋訂房", name, area, "訂房");
      search("搜尋官方網站", name, area, "官方網站");
    }
    if (category === "shopping") {
      const brand = named(field(fields, "brand"));
      const product = brand && !name.toLowerCase().includes(brand.toLowerCase()) ? `${brand} ${name}` : name;
      if (/蝦皮|shopee/iu.test(field(fields, "seller") ?? "")) link("在蝦皮搜尋", withQuery("https://shopee.tw/search", { keyword: product }));
      search("搜尋商品", product);
    }
  }
  return actions;
}

export function dateOnly(value: string | null): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000") || value.startsWith("9999")) return null;
  const timestamp = Date.parse(value + "T00:00:00Z");
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value ? value : null;
}

export function explicitInstant(value: string | null) {
  if (!value) return null;
  const match = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?(?:Z|[+-](?:0\d|1[0-3]):[0-5]\d|[+-]14:00)$/.exec(value);
  if (!match || !dateOnly(match[1])) return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
}

function nextDay(value: string) {
  return new Date(Date.parse(value + "T00:00:00Z") + 86_400_000).toISOString().slice(0, 10);
}

function calendarStamp(value: string) {
  return value.replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

function eventDetails(event: CalendarEvent) {
  return [event.originalDate && `截圖活動時間：${event.originalDate}`, event.deadline && `報名截止（截圖原文）：${event.deadline}`]
    .filter(Boolean).join("\n");
}

export function calendarUrl(event: CalendarEvent) {
  // Google Calendar templates require a range for timed events.
  if (!event.allDay && !event.end) return null;
  return withQuery("https://calendar.google.com/calendar/render", {
    action: "TEMPLATE", text: event.title, location: event.location ?? "", details: eventDetails(event),
    dates: [event.start, event.allDay ? nextDay(event.end ?? event.start) : event.end!].map(calendarStamp).join("/"),
  });
}

function calendarText(value: string) {
  return value.replace(/\\/g, "\\\\").replace(/\r\n|\r|\n/g, "\\n").replace(/[,;]/g, "\\$&")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
}

function foldLine(line: string) {
  const encoder = new TextEncoder();
  let length = 0;
  let folded = "";
  for (const char of line) {
    const size = encoder.encode(char).length;
    if (length + size > 75) { folded += "\r\n "; length = 1; }
    folded += char;
    length += size;
  }
  return folded;
}

export function calendarFile(event: CalendarEvent, uid: string, now = new Date()) {
  const suffix = event.allDay ? ";VALUE=DATE" : "";
  const end = event.allDay ? nextDay(event.end ?? event.start) : event.end;
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//LiveSave//Smart Actions//ZH-TW",
    "BEGIN:VEVENT", `UID:${calendarText(uid)}@livesave.local`, `DTSTAMP:${calendarStamp(now.toISOString())}`,
    `DTSTART${suffix}:${calendarStamp(event.start)}`, ...(end ? [`DTEND${suffix}:${calendarStamp(end)}`] : []),
    `SUMMARY:${calendarText(event.title)}`, `LOCATION:${calendarText(event.location ?? "")}`,
    `DESCRIPTION:${calendarText(eventDetails(event))}`, "END:VEVENT", "END:VCALENDAR",
  ].map(foldLine).join("\r\n") + "\r\n";
}
