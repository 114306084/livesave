import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { expect, test, type Page, type Response } from "@playwright/test";
import sharp from "sharp";
import { isAnalysisOutput } from "../../src/contracts/analysis";
import { organizationReasons } from "../../src/contracts/organization";
import { importAll } from "./sort-deck";

test.use({ viewport: { width: 390, height: 844 } });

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
  const nav = page.getByRole("navigation", { name: "工作區" });
  await expect(page.getByRole("region", { name: "收藏庫" })).toBeVisible();
  const importPanel = page.getByRole("region", { name: "匯入截圖" });

  async function upload(count: number, includeInvalid = false) {
    await nav.getByRole("button", { name: "匯入", exact: true }).click();
    const original = (index: number) => sharp({
      create: { width: 8, height: 8, channels: 3, background: { r: count, g: index, b: 20 } },
    }).png().toBuffer();
    const bytes = includeInvalid
      ? Array<Buffer>(count).fill(await original(0))
      : await Promise.all(Array.from({ length: count }, (_, index) => original(index)));
    const chosen = bytes.map((buffer, index) => ({
      name: `image-${index}.png`,
      mimeType: "image/png",
      buffer: includeInvalid && index === count - 1 ? Buffer.from("invalid-png") : buffer,
    }));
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
      importAll(page, chosen),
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
    const batchId = new URL(response.url()).pathname.split("/").at(-2);
    if (!batchId) throw new Error("Missing sealed batch ID");
    return { batchId, queued };
  }

  const { queued: [first] } = await upload(5, true);
  const claimed = await service.rpc("claim_next_analysis", { minimum_interval: 10 });
  expect(claimed.error).toBeNull();
  expect(claimed.data[0].id).toBe(first.jobId);
  const failure = await service.rpc("finish_analysis_job", {
    job_id: first.jobId, token: claimed.data[0].lease_token, output: null, failure_code: "invalid_ai_output",
  });
  expect(failure.data).toBe(true);
  await nav.getByRole("button", { name: "待處理", exact: true }).click();
  const failures = page.getByRole("region", { name: "失敗的截圖" });
  await page.route("**/retry", (route) => route.abort());
  await failures.getByRole("button", { name: "重試分析" }).click();
  await expect(failures.getByRole("alert")).toContainText("無法重試");
  await page.unroute("**/retry");
  await failures.getByRole("button", { name: "重試分析" }).click();
  await expect(failures.getByRole("status")).toContainText("已排入重試");
  await expect.poll(async () => {
    const { data } = await service.from("analysis_jobs").select("state").eq("id", first.jobId).single();
    return data?.state;
  }).toBe("queued");

  // This fixture verifies the real DB worker transaction and browser workflow.
  // It does not call Gemini or assert the accuracy of model output.
  const retry = await service.rpc("claim_analysis_jobs", { batch_limit: 1 });
  expect(retry.error).toBeNull();
  expect(retry.data[0].id).toBe(first.jobId);
  const done = await service.rpc("complete_analysis_for_review", {
    reasons: ["important_field_unclear"], job_id: first.jobId, token: retry.data[0].lease_token, output: {
      title: "測試咖啡店", summary: "來源卡片",
      extraction: { category: "food", fields: { venue: "咖啡店", dish: "拿鐵", address: null, price: null, url: null, extraInfo: null } },
    },
  });
  expect(done.error).toBeNull();
  expect(done.data).toBeTruthy();

  await nav.getByRole("button", { name: "匯入", exact: true }).click();
  const outcome = importPanel.getByRole("group", { name: "整理結果" });
  await expect(outcome.getByRole("status")).toHaveText("0 張整理好，1 張要你看，1 張沒有成功");
  await expect(outcome.getByText("略過 3 張重複截圖")).toBeVisible();
  await expect(importPanel.getByLabel("之前的匯入").locator("option:checked")).not.toContainText("尚待上傳");
  await importPanel.getByText("每張的詳細資料").click();
  const counts = await importPanel.getByLabel("篩選單張狀態").locator("option:not([value=all])").allTextContents();
  expect(counts.map((text) => Number(text.match(/（(\d+)）/)![1])).reduce((sum, count) => sum + count, 0)).toBe(5);
  await importPanel.getByLabel("篩選單張狀態").selectOption("review");
  await expect(importPanel.getByRole("button", { name: "核對這張" })).toHaveCount(1);
  await importPanel.getByRole("button", { name: "核對這張" }).click();
  const review = page.getByRole("region", { name: "待審草稿" });
  await expect(review.getByRole("region", { name: "核對草稿" }).getByText("重要欄位需要核對")).toBeVisible();
  await review.getByRole("checkbox", { name: /測試咖啡店/ }).check();
  await review.getByLabel("待處理項目的新類別").selectOption({ label: "旅遊" });
  await review.getByRole("button", { name: "批次改類別" }).click();
  await expect(review.getByRole("status")).toHaveText("已重新分類 1 張草稿。");
  await review.getByRole("button", { name: /^測試咖啡店/ }).click();
  await review.getByRole("button", { name: "編輯", exact: true }).click();
  await expect(review.getByLabel("主類別").locator("option:checked")).toHaveText("旅遊");
  await review.getByLabel("主類別").selectOption({ label: "美食" });
  await expect(review.getByRole("img", { name: "來源截圖 1" })).toBeVisible();
  await review.getByLabel("卡片標題").fill("已修正的拿鐵");
  await review.getByRole("button", { name: "確認並收藏" }).click();

  await nav.getByRole("button", { name: "收藏庫", exact: true }).click();
  const library = page.getByRole("region", { name: "收藏庫" });
  const categoryFilter = library.getByRole("group", { name: "類別篩選" });
  await library.getByLabel("搜尋收藏").fill("拿鐵");
  await categoryFilter.getByRole("button", { name: "美食" }).click();
  await expect(library.getByRole("button", { name: /已修正的拿鐵/ })).toBeVisible();
  await categoryFilter.getByRole("button", { name: "旅遊" }).click();
  await expect(library.getByText("沒有符合的收藏。")).toBeVisible();

  await page.getByRole("button", { name: "登出" }).click();
  await signIn(page, email, password);
  await library.getByLabel("搜尋收藏").fill("已修正");
  await library.getByRole("button", { name: /已修正的拿鐵/ }).click();
  await expect(library.getByRole("img", { name: "來源截圖 1" })).toBeVisible();
  await expect(library.getByLabel("摘要")).toHaveCount(0);
  await library.getByRole("button", { name: "編輯", exact: true }).click();
  await library.getByLabel("摘要").fill("重新登入後編輯");
  await library.getByRole("button", { name: "儲存卡片" }).click();
  await expect(library.getByRole("status").filter({ hasText: "已儲存卡片" })).toBeVisible();
  const persisted = await service.from("cards").select("summary,state").eq("id", done.data).single();
  expect(persisted.data).toEqual({ summary: "重新登入後編輯", state: "confirmed" });

  expect((await service.from("cards").select("archive_method").eq("id", done.data).single()).data?.archive_method).toBe("manual");

  await nav.getByRole("button", { name: "分類", exact: true }).click();
  const groups = page.getByRole("region", { name: "分類與收藏集合" });
  await groups.getByLabel("自訂類別名稱").fill("咖啡筆記");
  await groups.getByRole("button", { name: "儲存自訂類別" }).click();
  await expect(groups.getByRole("status")).toHaveText("已儲存。");
  await groups.getByLabel("收藏集合名稱").fill("日常收藏");
  await groups.getByRole("button", { name: "儲存收藏集合" }).click();
  await expect(groups.getByRole("status")).toHaveText("已儲存。");
  await nav.getByRole("button", { name: "收藏庫", exact: true }).click();
  await expect(categoryFilter.getByRole("button", { name: "咖啡筆記" })).toHaveCount(1);
  await library.getByRole("button", { name: /已修正的拿鐵/ }).click();
  const membership = library.getByRole("checkbox", { name: "日常收藏" });
  await membership.click();
  await expect(membership).toBeChecked();
  await expect(library.getByRole("status").filter({ hasText: "已更新集合" })).toBeVisible();
  await library.getByLabel("集合篩選").selectOption({ label: "日常收藏" });
  await expect(library.getByRole("button", { name: /已修正的拿鐵/ })).toBeVisible();

  async function finishControlledBatch(count: number) {
    const { batchId, queued } = await upload(count);
    const indexes = new Map(queued.map(({ jobId, index }) => [jobId, index]));
    const cards = new Map<number, string>();
    const expected = { automatic: 0, review: 0, failed: 0 };

    // Controlled extraction, using real leases and completion RPCs without Gemini or timed dispatch.
    while (indexes.size) {
      const claims = await service.rpc("claim_analysis_jobs", { batch_limit: 10 });
      expect(claims.error).toBeNull();
      expect(claims.data?.length).toBeGreaterThan(0);
      for (const claim of claims.data) {
        const index = indexes.get(claim.id);
        if (index === undefined) throw new Error("Expected a disposable queue containing only this batch");
        indexes.delete(claim.id);
        const lease = { job_id: claim.id, token: claim.lease_token };
        if (index % 5 === 4) {
          const failure = await service.rpc("finish_analysis_job", { ...lease, output: null, failure_code: "invalid_ai_output" });
          expect(failure.error).toBeNull();
          expect(failure.data).toBe(true);
          expected.failed++;
          continue;
        }
        const review = index % 5 === 3;
        const title = count === 30 && index === 0 ? "自動整理的咖啡" : `測試活動 ${count}-${index}`;
        const output = {
          title, summary: "受控擷取測試",
          extraction: { category: "event", fields: {
            eventName: title, organizer: null, dateText: review ? "12/10 暫定" : "2024-02-29",
            deadlineText: null, address: null, price: null, url: null, extraInfo: null,
          } },
        };
        if (!isAnalysisOutput(output)) throw new Error("Invalid controlled extraction");
        const reasons = organizationReasons(output);
        expect(reasons).toEqual(review ? ["important_field_unclear"] : []);
        const result = await service.rpc("complete_analysis_with_organization", { ...lease, reasons, output });
        expect(result.error).toBeNull();
        expect(result.data).toBeTruthy();
        cards.set(index, result.data);
        expected[review ? "review" : "automatic"]++;
      }
    }
    const terminal = await service.rpc("read_import_batch", { p_user: userId, p_batch: batchId });
    expect(terminal.error).toBeNull();
    expect(terminal.data).toHaveLength(count);
    for (const item of terminal.data) {
      const review = item.item_index % 5 === 3;
      const failed = item.item_index % 5 === 4;
      expect(item).toMatchObject({
        sealed: true,
        job_state: failed ? "failed" : "succeeded",
        canonical_state: failed ? "failed" : "succeeded",
        organization_outcome: failed ? null : review ? "review" : "automatic",
        card_state: failed ? null : review ? "draft" : "confirmed",
      });
    }
    expect(expected).toEqual({ automatic: count * 3 / 5, review: count / 5, failed: count / 5 });
    return cards;
  }

  const autoId = (await finishControlledBatch(30)).get(0);
  if (!autoId) throw new Error("Missing automatic card");
  const archived = await service.from("cards").select("state,archive_method,review_reasons").eq("id", autoId).single();
  expect(archived.data).toEqual({ state: "confirmed", archive_method: "automatic", review_reasons: [] });
  await nav.getByRole("button", { name: "收藏庫", exact: true }).click();
  await library.getByRole("button", { name: /自動整理的咖啡/ }).click();
  const opened = library.getByRole("region", { name: "收藏內容" });
  await expect(opened.getByRole("heading", { name: "自動整理的咖啡" })).toBeVisible();
  await expect(opened.getByText("未核對")).toBeVisible();
  await opened.getByRole("button", { name: "內容沒問題" }).click();
  await expect(library.getByRole("status")).toHaveText("已標示為核對過。");
  await expect(opened.getByText("未核對")).toHaveCount(0);
  await opened.getByRole("button", { name: "編輯", exact: true }).click();
  await library.getByLabel("卡片標題").fill("已修正自動歸檔");
  await library.getByLabel("主類別").selectOption({ label: "其他" });
  await library.getByRole("button", { name: "儲存卡片" }).click();
  await expect(library.getByRole("status")).toHaveText("已儲存卡片。");
  expect((await service.from("cards").select("archive_method,title,categories(preset_key)").eq("id", autoId).single()).data)
    .toEqual({ archive_method: "automatic", title: "已修正自動歸檔", categories: { preset_key: "other" } });
  await finishControlledBatch(50);
  const batchPicker = importPanel.getByLabel("之前的匯入");
  const selectedBatch = await batchPicker.inputValue();
  expect(selectedBatch).toBeTruthy();
  const batchRoute = `**/api/imports/${selectedBatch}`;
  await page.route(batchRoute, (route) => route.fulfill({ status: 401, json: { error: { code: "unauthenticated" } } }));
  await page.reload();
  await nav.getByRole("button", { name: "匯入", exact: true }).click();
  await expect(importPanel.getByRole("alert")).toContainText("請重新登入");
  await page.unroute(batchRoute);
  await page.getByRole("button", { name: "登出" }).click();
  await signIn(page, email, password);
  await nav.getByRole("button", { name: "匯入", exact: true }).click();
  await expect(batchPicker).toHaveValue(selectedBatch);
  await expect(outcome).toBeVisible();
  await page.route(batchRoute, (route) => route.abort());
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(importPanel.getByRole("alert")).toContainText("服務暫時不可用");
  await page.unroute(batchRoute);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(importPanel.getByRole("alert")).toHaveCount(0);
  await expect(batchPicker).toHaveValue(selectedBatch);
  await nav.getByRole("button", { name: "收藏庫", exact: true }).click();
  await categoryFilter.getByRole("button", { name: "其他", exact: true }).click();
  await library.getByLabel("搜尋收藏").fill("ＱＡ　　跨 類");
  const edited = await service.from("cards").update({ summary: "QA 跨類備註" }).eq("id", autoId);
  expect(edited.error).toBeNull();
  await library.getByLabel("搜尋收藏").fill("ＱＡ　　跨類備");
  await expect(library.getByRole("button", { name: /已修正自動歸檔/ })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
