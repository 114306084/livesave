import { createHash, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";
import sharp from "sharp";

test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });

test.skip(process.env.LIVESAVE_VERIFY_LOCAL_SUPABASE !== "1", "Requires a disposable Supabase stack");

test("related screenshots merge with two original previews and split back into distinct drafts", async ({ page }) => {
  const url = process.env.LIVESAVE_TEST_SUPABASE_URL;
  const key = process.env.LIVESAVE_TEST_SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key || !["127.0.0.1", "[::1]"].includes(new URL(url).hostname)) {
    throw new Error("A disposable loopback Supabase origin is required");
  }
  const db = createClient(url, key, { auth: { persistSession: false } });
  const email = `related-${randomUUID()}@example.com`;
  const password = randomUUID();
  const account = await db.auth.admin.createUser({ email, password, email_confirm: true });
  expect(account.error).toBeNull();
  const userId = account.data.user!.id;
  const category = await db.from("categories").select("id").eq("user_id", userId).eq("preset_key", "food").single();
  expect(category.error).toBeNull();
  const batchId = randomUUID();
  expect((await db.from("import_batches").insert({ id: batchId, user_id: userId, expected_count: 2 })).error).toBeNull();
  for (const index of [0, 1]) {
    const imageId = randomUUID();
    const jobId = randomUUID();
    const cardId = randomUUID();
    const bytes = await sharp({ create: { width: 8, height: 8, channels: 3, background: { r: index, g: 45, b: 30 } } }).png().toBuffer();
    expect((await db.storage.from("screenshots").upload(`${userId}/${imageId}`, bytes, { contentType: "image/png" })).error).toBeNull();
    expect((await db.from("images").insert({
      id: imageId, user_id: userId, sha256: createHash("sha256").update(bytes).digest("hex"),
      mime_type: "image/png", byte_size: bytes.length,
    })).error).toBeNull();
    const fields = { venue: "Cafe Fixture", price: index ? "150" : "100", dish: null, address: null, url: null };
    const title = `咖啡截圖 ${index + 1}`;
    expect((await db.from("analysis_jobs").insert({
      id: jobId, user_id: userId, batch_id: batchId, image_id: imageId, item_index: index, state: "succeeded",
      result: { title, summary: "", extraction: { category: "food", fields } },
    })).error).toBeNull();
    expect((await db.from("cards").insert({
      id: cardId, user_id: userId, origin_job_id: jobId, category_id: category.data!.id, title, extracted_fields: fields, state: "confirmed",
    })).error).toBeNull();
    expect((await db.from("card_images").insert({ user_id: userId, card_id: cardId, image_id: imageId })).error).toBeNull();
  }

  await page.goto("/");
  await page.getByLabel("電子郵件").fill(email);
  await page.getByLabel("密碼").fill(password);
  await page.getByRole("button", { name: "登入", exact: true }).click();
  const nav = page.getByRole("navigation", { name: "工作區" });
  await nav.getByRole("button", { name: "待處理", exact: true }).click();
  const suggestions = page.getByRole("region", { name: "相關截圖建議" });
  await suggestions.getByRole("button", { name: "接受合併" }).click();
  await suggestions.getByText("合併歷史與拆分").click();
  await suggestions.getByText(/欄位來源/).click();
  await expect(suggestions.getByText("price · 待確認")).toBeVisible();
  await expect(suggestions.getByText(/｜100/)).toBeVisible();
  await expect(suggestions.getByText(/｜150/)).toBeVisible();
  const review = page.getByRole("region", { name: "待審草稿" });
  await expect(review.getByRole("img", { name: /來源截圖/ })).toHaveCount(2);
  await review.getByRole("button", { name: "編輯", exact: true }).click();
  await expect(review.getByLabel("價格")).toHaveValue("");
  await review.getByLabel("卡片標題").fill("合併後的修訂");
  await review.getByLabel("價格").fill("125");
  await review.getByRole("button", { name: "確認並收藏" }).click();
  const library = page.getByRole("region", { name: "收藏庫" });
  await nav.getByRole("button", { name: "分類", exact: true }).click();
  const groups = page.getByRole("region", { name: "分類與收藏集合" });
  await groups.getByLabel("收藏集合名稱").fill("合併後新增集合");
  await groups.getByRole("button", { name: "儲存收藏集合" }).click();
  await expect(groups.getByRole("status")).toHaveText("已儲存。");
  await nav.getByRole("button", { name: "收藏庫", exact: true }).click();
  await library.getByRole("button", { name: /合併後的修訂/ }).click();
  await library.getByRole("checkbox", { name: "合併後新增集合" }).click();
  await expect(library.getByText("已更新集合。")).toBeVisible();

  await nav.getByRole("button", { name: "待處理", exact: true }).click();
  await suggestions.getByText("合併歷史與拆分").click();
  page.once("dialog", (dialog) => void dialog.accept());
  await suggestions.getByRole("button", { name: "拆分並恢復原卡片" }).click();
  await expect(suggestions.getByText("已拆分，原卡片已恢復。")).toBeVisible();
  await suggestions.getByText("查看拆分前的合併版本").click();
  await expect(suggestions.getByText("合併後的修訂", { exact: true })).toBeVisible();
  await expect(suggestions.getByText("125", { exact: true })).toBeVisible();
  await expect(suggestions.getByText("拆分前集合｜合併後新增集合")).toBeVisible();
  await expect(suggestions.getByText("來源原圖共 2 張")).toBeVisible();
  await nav.getByRole("button", { name: "收藏庫", exact: true }).click();
  await expect(library.getByRole("button", { name: /咖啡截圖 1/ })).toBeVisible();
  await expect(library.getByRole("button", { name: /咖啡截圖 2/ })).toBeVisible();

  await library.getByRole("button", { name: /咖啡截圖 1/ }).click();
  page.once("dialog", (dialog) => void dialog.accept());
  await library.getByRole("button", { name: "刪除卡片" }).click();
  await expect(library.getByText("已刪除卡片。")).toBeVisible();
  await expect(library.getByRole("button", { name: /咖啡截圖 1/ })).toHaveCount(0);
  await library.getByRole("button", { name: /咖啡截圖 2/ }).click();
  await expect(library.getByRole("region", { name: "收藏內容" }).getByRole("heading", { name: "咖啡截圖 2" })).toBeVisible();
  const stale = await db.from("cards").delete().eq("user_id", userId).eq("title", "咖啡截圖 2").select("id");
  expect(stale.data).toHaveLength(1);
  page.once("dialog", (dialog) => void dialog.accept());
  await library.getByRole("button", { name: "刪除卡片" }).click();
  await expect(library.getByText(/未刪除卡片/)).toBeVisible();
  await expect(library.getByText("已刪除卡片。")).toHaveCount(0);

  await page.reload();
  await nav.getByRole("button", { name: "待處理", exact: true }).click();
  await suggestions.getByText("合併歷史與拆分").click();
  await suggestions.getByText("查看拆分前的合併版本").click();
  await expect(suggestions.getByText("拆分前集合｜合併後新增集合")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const originals = await db.from("images").select("id", { count: "exact", head: true }).eq("user_id", userId);
  expect(originals.count).toBe(2);
  const history = await db.from("merge_suggestions").select("state,split_at,split_revision,first_card_id,second_card_id")
    .eq("user_id", userId).eq("state", "accepted").single();
  expect(history.error).toBeNull();
  expect(history.data?.split_at).toBeTruthy();
  expect(history.data?.split_revision.fields.price).toBe("125");
  expect([history.data?.first_card_id, history.data?.second_card_id]).toEqual([null, null]);
});
