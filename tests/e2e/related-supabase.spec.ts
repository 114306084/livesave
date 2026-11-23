import { createHash, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";
import sharp from "sharp";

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
      id: cardId, user_id: userId, origin_job_id: jobId, category_id: category.data!.id, title, extracted_fields: fields,
    })).error).toBeNull();
    expect((await db.from("card_images").insert({ user_id: userId, card_id: cardId, image_id: imageId })).error).toBeNull();
  }

  await page.goto("/");
  await page.getByLabel("電子郵件").fill(email);
  await page.getByLabel("密碼").fill(password);
  await page.getByRole("button", { name: "登入", exact: true }).click();
  const suggestions = page.getByRole("region", { name: "相關截圖建議" });
  await suggestions.getByRole("button", { name: "接受合併" }).click();
  await suggestions.getByText(/欄位來源/).click();
  await expect(suggestions.getByText("price · 待確認")).toBeVisible();
  await expect(suggestions.getByText(/｜100/)).toBeVisible();
  await expect(suggestions.getByText(/｜150/)).toBeVisible();
  const review = page.getByRole("region", { name: "待審草稿" });
  await expect(review.getByRole("img", { name: /來源截圖/ })).toHaveCount(2);
  await expect(review.getByLabel("價格")).toHaveValue("");
  await suggestions.getByRole("button", { name: "拆分並恢復原卡片" }).click();
  await expect(suggestions.getByText("已拆分，原卡片已恢復。")).toBeVisible();
  await expect(review.getByRole("button", { name: "咖啡截圖 1", exact: true })).toBeVisible();
  await expect(review.getByRole("button", { name: "咖啡截圖 2", exact: true })).toBeVisible();
  const originals = await db.from("images").select("id", { count: "exact", head: true }).eq("user_id", userId);
  expect(originals.count).toBe(2);
});
