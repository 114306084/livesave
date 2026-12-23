import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 } });
test.skip(process.env.LIVESAVE_VERIFY_LOCAL_SUPABASE !== "1", "Requires disposable Supabase");

test("shows safe mobile links and exports a user-confirmed calendar event", async ({ page }) => {
  const url = new URL(process.env.LIVESAVE_TEST_SUPABASE_URL ?? "");
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1") throw Error("Only isolated loopback Supabase is supported");
  const db = createClient(url.origin, process.env.LIVESAVE_TEST_SUPABASE_SERVICE_ROLE_KEY!);
  const email = `actions-${randomUUID()}@example.com`;
  const password = randomUUID();
  const account = await db.auth.admin.createUser({ email, password, email_confirm: true });
  expect(account.error).toBeNull();
  const user_id = account.data.user!.id;
  const categories = await db.from("categories").select("id,preset_key").eq("user_id", user_id);
  expect(categories.error).toBeNull();
  const cases = [
    ["food", "同名咖啡店", { venue: "同名咖啡 & 茶", address: "台北市中山路12號" }],
    ["event", "公開競賽", { eventName: "公開競賽", dateText: "11/30 上午九點", deadlineText: "11/25" }],
    ["lodging", "曙光旅館", { property: "曙光旅館", officialUrl: "https://stay.example.com", bookingUrl: "https://www.agoda.com/tw-zh/sunrise/hotel/taipei-tw.html", price: "NT$3000" }],
    ["food", "牛排約會餐廳", { venue: "benjamin butter", address: "信義區" }],
    ["shopping", "兒童相機", { product: "兒童相機", brand: "TOPSON", seller: "蝦皮直營" }],
  ] as const;
  const saved = await db.from("cards").insert(cases.map(([category, title, fields]) => ({
    user_id, category_id: categories.data!.find(({ preset_key }) => preset_key === category)!.id,
    title, extracted_fields: fields, state: "confirmed",
  })));
  expect(saved.error).toBeNull();
  await page.goto("/");
  await page.getByLabel("電子郵件").fill(email);
  await page.getByLabel("密碼").fill(password);
  await page.getByRole("button", { name: "登入", exact: true }).click();
  const library = page.getByRole("region", { name: "收藏庫" });
  await library.getByRole("button", { name: /看全部 5 張/ }).click();
  const card = library.getByRole("region", { name: "收藏內容" });
  async function open(title: string) {
    if (await card.isVisible()) await card.getByRole("button", { name: "關閉" }).click();
    await library.getByRole("listitem").filter({ hasText: title }).getByRole("button").click();
    await expect(card.getByRole("heading", { name: title })).toBeVisible();
  }
  await open("同名咖啡店");
  const link = card.getByRole("link", { name: "在 Google Maps 搜尋" });
  const href = new URL((await link.getAttribute("href"))!);
  expect(href.host).toBe("www.google.com");
  expect(href.searchParams.get("query")).toBe("同名咖啡 & 茶 台北市中山路12號");
  await expect(link).toHaveAttribute("target", "_blank");
  await page.context().route("https://www.google.com/maps/**", (route) => route.fulfill({ body: "map handoff" }));
  const [popup] = await Promise.all([page.context().waitForEvent("page"), link.click()]);
  await popup.waitForURL("https://www.google.com/maps/**");
  expect(new URL(popup.url()).searchParams.get("query")).toBe(href.searchParams.get("query"));
  await popup.close();

  await open("牛排約會餐廳");
  await expect(card.getByRole("link", { name: "在 Google Maps 搜尋（請核對地點）" })).toHaveAttribute("href", /query=benjamin\+butter\+/);
  await expect(card.getByRole("link", { name: "搜尋菜單與訂位" })).toBeVisible();
  await open("兒童相機");
  await expect(card.getByRole("link", { name: "在蝦皮搜尋" })).toHaveAttribute("href", /^https:\/\/shopee\.tw\/search\?keyword=TOPSON/);
  await open("曙光旅館");
  await expect(card.getByRole("link", { name: "擷取的 Agoda 訂房連結" })).toBeVisible();
  await expect(card.getByRole("link", { name: /前往 stay/ })).toHaveCount(0);
  await card.getByRole("button", { name: /查看擷取網址/ }).click();
  await expect(card.getByRole("link", { name: /前往 stay/ })).toHaveAttribute("rel", "noopener noreferrer");

  await open("公開競賽");
  await card.getByRole("button", { name: "確認活動日期" }).click();
  await expect(library.getByRole("link", { name: "預填 Google Calendar" })).toHaveCount(0);
  await library.getByLabel("開始日期").fill("2026-11-30");
  await library.getByLabel("開始時間").fill("09:00");
  await library.getByLabel("結束時間").fill("10:00");
  await library.getByLabel("UTC 時差").fill("+08:00");
  await library.getByRole("button", { name: "確認並預覽行事曆" }).click();
  const calendar = library.getByRole("link", { name: "預填 Google Calendar" });
  expect(new URL((await calendar.getAttribute("href"))!).searchParams.get("dates")).toBe("20261130T010000Z/20261130T020000Z");
  const [download] = await Promise.all([page.waitForEvent("download"), library.getByRole("button", { name: "下載 .ics" }).click()]);
  const bytes = await readFile((await download.path())!, "utf8");
  expect(bytes).toContain("DTSTART:20261130T010000Z");
  expect(bytes.replace(/\r\n[ \t]/g, "")).toContain("報名截止（截圖原文）：11/25");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
