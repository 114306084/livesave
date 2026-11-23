import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { expect, test, type Page, type Response } from "@playwright/test";
import sharp from "sharp";

test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });

const enabled = process.env.LIVESAVE_VERIFY_LOCAL_SUPABASE === "1";
test.skip(!enabled, "Requires a disposable Supabase stack on loopback");

async function signIn(page: Page, email: string, password: string) {
  await page.getByLabel("電子郵件").fill(email);
  await page.getByLabel("密碼").fill(password);
  await page.getByRole("button", { name: "登入", exact: true }).click();
  await expect(page.getByRole("button", { name: "登出" })).toBeVisible();
}

test("real private uploads, retry, review and library persistence", async ({ page }) => {
  test.setTimeout(240_000);
  const url = process.env.LIVESAVE_TEST_SUPABASE_URL;
  const key = process.env.LIVESAVE_TEST_SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Disposable Supabase configuration missing");
  const endpoint = new URL(url);
  if (endpoint.protocol !== "http:" || !["127.0.0.1", "[::1]"].includes(endpoint.hostname)) {
    throw new Error("Only a disposable loopback Supabase instance can run this test");
  }
  const service = createClient(url, key, {
    auth: { persistSession: false },
    global: { fetch: (input, init) => fetch(input, { ...init, redirect: "error" }) },
  });
  const email = `browser-${randomUUID()}@example.com`;
  const password = randomUUID();
  const account = await service.auth.admin.createUser({ email, password, email_confirm: true });
  expect(account.error).toBeNull();
  if (!account.data.user) throw new Error("Missing test user");
  const userId = account.data.user.id;

  await page.goto("/");
  await signIn(page, email, password);
  const importPanel = page.getByRole("region", { name: "匯入截圖" });

  async function upload(count: number, includeInvalid = false) {
    const original = (index: number) => sharp({
      create: { width: 8, height: 8, channels: 3, background: { r: count, g: index, b: 20 } },
    }).png().toBuffer();
    const bytes = includeInvalid
      ? Array<Buffer>(count).fill(await original(0))
      : await Promise.all(Array.from({ length: count }, (_, index) => original(index)));
    await importPanel.getByLabel("選擇截圖").setInputFiles(bytes.map((buffer, index) => ({
      name: `image-${index}.png`,
      mimeType: "image/png",
      buffer: includeInvalid && index === count - 1 ? Buffer.from("invalid-png") : buffer,
    })));
    const errors: string[] = [];
    const capture = async (response: Response) => {
      const path = new URL(response.url()).pathname;
      if (!path.includes("/imports") && !path.includes("/storage/v1/")) return;
      if (response.status() >= 400) {
        const result = await response.json().catch(() => null);
        errors.push(`${response.request().method()} ${path}: ${response.status()} ${result?.error?.code ?? result?.statusCode ?? ""}`);
      }
    };
    page.on("response", capture);
    const sealed = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/seal"), { timeout: 40_000 });
    const response = await Promise.all([
      sealed,
      importPanel.getByRole("button", { name: `匯入 ${count} 張` }).click(),
    ]).then(([reply]) => reply).catch(async (cause: unknown) => {
      const status = (await importPanel.innerText()).slice(0, 1200);
      throw new Error(`Could not seal ${count} items. ${status}\n${errors.join("\n")}`, { cause });
    }).finally(() => page.off("response", capture));
    expect(response.status(), errors.join("\n")).toBe(200);
    const progress = await response.json();
    expect(progress.items).toHaveLength(count);
    type Item = { state: string; index: number; jobId: string; imageId: string };
    const queued = progress.items.filter(({ state }: Item) => state === "queued") as Item[];
    expect(queued).toHaveLength(includeInvalid ? 1 : count);
    expect(progress.items.filter(({ state }: Item) => state === "duplicate")).toHaveLength(includeInvalid ? count - 2 : 0);
    if (includeInvalid) expect(progress.items[count - 1].errorCode).toBe("invalid_image");
    for (let offset = 0; offset < queued.length; offset += 5) {
      await Promise.all(queued.slice(offset, offset + 5).map(async ({ index, imageId }) => {
        const downloaded = await service.storage.from("screenshots").download(`${userId}/${imageId}`);
        expect(downloaded.error).toBeNull();
        if (!downloaded.data) throw new Error("Missing original");
        expect(Buffer.from(await downloaded.data.arrayBuffer())).toEqual(bytes[index]);
      }));
    }
    return queued[0];
  }

  const first = await upload(5, true);
  const claimed = await service.rpc("claim_next_analysis", { minimum_interval: 10 });
  expect(claimed.error).toBeNull();
  expect(claimed.data[0].id).toBe(first.jobId);
  const failure = await service.rpc("finish_analysis_job", {
    job_id: first.jobId, token: claimed.data[0].lease_token, output: null, failure_code: "invalid_ai_output",
  });
  expect(failure.data).toBe(true);
  await importPanel.getByRole("button", { name: "重試分析" }).first().click();
  await expect.poll(async () => {
    const { data } = await service.from("analysis_jobs").select("state").eq("id", first.jobId).single();
    return data?.state;
  }).toBe("queued");

  // This fixture verifies the real DB worker transaction and browser workflow.
  // It does not call Gemini or assert the accuracy of model output.
  const retry = await service.rpc("claim_analysis_jobs", { batch_limit: 1 });
  expect(retry.error).toBeNull();
  expect(retry.data[0].id).toBe(first.jobId);
  const done = await service.rpc("complete_analysis_with_draft", {
    job_id: first.jobId, token: retry.data[0].lease_token, output: {
      title: "測試咖啡店", summary: "來源卡片",
      extraction: { category: "food", fields: { venue: "咖啡店", dish: "拿鐵", address: null, price: null, url: null } },
    },
  });
  expect(done.error).toBeNull();
  expect(done.data).toBeTruthy();

  await importPanel.getByRole("button", { name: "審核草稿" }).first().click();
  const review = page.getByRole("region", { name: "待審草稿" });
  await expect(review.getByRole("img", { name: "來源截圖 1" })).toBeVisible();
  await review.getByLabel("卡片標題").fill("已修正的拿鐵");
  await review.getByRole("button", { name: "確認並收藏" }).click();

  const library = page.getByRole("region", { name: "收藏庫" });
  await library.getByLabel("搜尋收藏").fill("拿鐵");
  await library.getByLabel("類別篩選").selectOption({ label: "美食" });
  await expect(library.getByRole("button", { name: /已修正的拿鐵/ })).toBeVisible();
  await library.getByLabel("類別篩選").selectOption({ label: "旅遊" });
  await expect(library.getByText("沒有符合的收藏。")).toBeVisible();

  await page.getByRole("button", { name: "登出" }).click();
  await signIn(page, email, password);
  await library.getByLabel("搜尋收藏").fill("已修正");
  await library.getByRole("button", { name: /已修正的拿鐵/ }).click();
  await expect(library.getByRole("img", { name: "來源截圖 1" })).toBeVisible();
  await library.getByLabel("摘要").fill("重新登入後編輯");
  await library.getByRole("button", { name: "儲存卡片" }).click();
  await expect(library.getByRole("status").filter({ hasText: "已儲存卡片" })).toBeVisible();
  const persisted = await service.from("cards").select("summary,state").eq("id", done.data).single();
  expect(persisted.data).toEqual({ summary: "重新登入後編輯", state: "confirmed" });

  await library.getByLabel("自訂類別名稱").fill("咖啡筆記");
  await library.getByRole("button", { name: "儲存自訂類別" }).click();
  await expect(library.getByLabel("類別篩選").locator("option", { hasText: "咖啡筆記" })).toHaveCount(1);
  await library.getByLabel("收藏集合名稱").fill("日常收藏");
  await library.getByRole("button", { name: "儲存收藏集合" }).click();
  const membership = library.getByRole("checkbox", { name: "日常收藏" });
  await membership.click();
  await expect(membership).toBeChecked();
  await expect(library.getByRole("status").filter({ hasText: "已更新集合" })).toBeVisible();
  await library.getByLabel("集合篩選").selectOption({ label: "日常收藏" });
  await expect(library.getByRole("button", { name: /已修正的拿鐵/ })).toBeVisible();

  await upload(30);
  await upload(50);
  const interrupted = await page.request.post("/api/imports", { data: { expectedCount: 1 } });
  expect(interrupted.ok()).toBe(true);
  const { batchId } = await interrupted.json();
  await page.evaluate(({ id, account }) => sessionStorage.setItem(`livesave:batch:${account}`, id),
    { id: batchId, account: userId });
  await page.reload();
  const restoredFile = await sharp({ create: { width: 8, height: 8, channels: 3, background: { r: 11, g: 81, b: 90 } } }).png().toBuffer();
  await page.getByLabel("重新選取待上傳截圖").setInputFiles({ name: "resume.png", mimeType: "image/png", buffer: restoredFile });
  const [resumed] = await Promise.all([
    page.waitForResponse((response) => response.url().endsWith(`/imports/${batchId}/seal`) && response.ok()),
    page.getByRole("button", { name: "重試待上傳圖片" }).click(),
  ]);
  expect((await resumed.json()).items[0].state).toBe("queued");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
