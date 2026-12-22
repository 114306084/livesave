import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { expect, test, type Page } from "@playwright/test";

const oldApp = process.env.LIVESAVE_REHEARSAL_MAIN_URL;
test.skip(!oldApp || process.env.LIVESAVE_VERIFY_LOCAL_SUPABASE !== "1",
  "Requires main and the current build connected to the same upgraded disposable Supabase");

function loopback(value: string | undefined) {
  const url = new URL(value ?? "");
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port) throw Error("Requires loopback");
  return url.origin;
}

test("main can read and edit a card confirmed by the newer build after migrations", async ({ page, browser }) => {
  const legacy = loopback(oldApp);
  const api = loopback(process.env.LIVESAVE_TEST_SUPABASE_URL);
  const service = createClient(api, process.env.LIVESAVE_TEST_SUPABASE_SERVICE_ROLE_KEY!);
  const email = `recovery-${randomUUID()}@example.com`;
  const password = randomUUID();
  const account = await service.auth.admin.createUser({ email, password, email_confirm: true });
  expect(account.error).toBeNull();
  const user_id = account.data.user!.id;
  const category = await service.from("categories").select("id")
    .eq("user_id", user_id).eq("preset_key", "other").single();
  expect(category.error).toBeNull();
  const title = "新版確認回復驗收";
  const cardId = randomUUID();
  expect((await service.from("cards").insert({
    id: cardId, user_id, category_id: category.data!.id, state: "draft", title,
    extracted_fields: { notes: "保留整理原值" },
  })).error).toBeNull();

  async function signIn(target: Page, url: string) {
    await target.goto(url);
    await target.getByLabel("電子郵件").fill(email);
    await target.getByLabel("密碼").fill(password);
    await target.getByRole("button", { name: "登入", exact: true }).click();
  }

  await signIn(page, "/");
  await page.getByRole("button", { name: "待處理", exact: true }).click();
  await page.getByRole("button", { name: "核對後確認" }).click();
  const preview = page.getByRole("region", { name: /確認前預覽/ });
  await preview.getByRole("checkbox", { name: /沒有來源圖/ }).check();
  await preview.getByRole("button", { name: "確認收藏這些卡片" }).click();
  await expect(page.getByText(/已確認 1 張草稿/)).toBeVisible();

  const main = await browser.newPage();
  await signIn(main, legacy);
  const library = main.getByRole("region", { name: "收藏庫" });
  await library.getByLabel("搜尋收藏").fill(title);
  await library.getByRole("button", { name: new RegExp(title) }).click();
  await library.getByLabel("摘要").fill("回切舊版後儲存");
  await library.getByRole("button", { name: "儲存卡片" }).click();
  await expect(library.getByText("已儲存卡片。")).toBeVisible();
  await main.close();

  await page.reload();
  const current = page.getByRole("region", { name: "收藏庫" });
  await current.getByLabel("搜尋收藏").fill(title);
  await current.getByRole("button", { name: new RegExp(title) }).click();
  await expect(current.getByRole("region", { name: "收藏內容" }).getByText("回切舊版後儲存")).toBeVisible();
  const result = await service.from("cards").select("human_reviewed_at,archive_method,state,extracted_fields")
    .eq("id", cardId).single();
  expect(result.error).toBeNull();
  expect(result.data).toMatchObject({
    state: "confirmed", archive_method: "manual", human_reviewed_at: expect.any(String),
    extracted_fields: { notes: "保留整理原值" },
  });
});
