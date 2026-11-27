import { createHash, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";
import fixtures from "../fixtures/release-lifestyle.json";
import { screenshotMarkup } from "../fixtures/release-lifestyle.mjs";

test.skip(process.env.LIVESAVE_VERIFY_LOCAL_SUPABASE !== "1", "Requires disposable local Supabase");

for (const width of [390, 1440]) {
  test(`confirms 30 controlled drafts at ${width}px`, async ({ page }, info) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height: 900 });
    const url = new URL(process.env.LIVESAVE_TEST_SUPABASE_URL ?? "");
    if (url.hostname !== "127.0.0.1" || url.protocol !== "http:") throw Error("Requires loopback Supabase");
    const service = createClient(url.origin, process.env.LIVESAVE_TEST_SUPABASE_SERVICE_ROLE_KEY!);
    const email = `review-${randomUUID()}@example.com`;
    const password = randomUUID();
    const user = await service.auth.admin.createUser({ email, password, email_confirm: true });
    expect(user.error).toBeNull();
    const user_id = user.data.user!.id;
    const categories = await service.from("categories").select("id,preset_key").eq("user_id", user_id);
    expect(categories.error).toBeNull();
    const groups = new Map(categories.data!.map(({ id, preset_key }) => [preset_key, id]));
    const render = await page.context().newPage();
    await render.setViewportSize({ width: 390, height: 520 });
    for (let index = 0; index < 30; index++) {
      const id = randomUUID();
      const cardId = randomUUID();
      const sample = fixtures[index];
      await render.setContent(screenshotMarkup(sample));
      const bytes = await render.screenshot();
      expect((await service.storage.from("screenshots").upload(`${user_id}/${id}`, bytes, { contentType: "image/png" })).error).toBeNull();
      expect((await service.from("images").insert({
        id, user_id, sha256: createHash("sha256").update(bytes).digest("hex"), mime_type: "image/png", byte_size: bytes.length,
      })).error).toBeNull();
      expect((await service.from("cards").insert({
        id: cardId, user_id, state: "draft", title: `${sample.title} · ${sample.id}`,
        category_id: groups.get(sample.category), extracted_fields: { [sample.field]: sample.title,
          ...(sample.case === "ambiguous_date" && { dateText: null }) },
        review_reasons: sample.case === "ambiguous_date" ? ["important_field_unclear", "source_unverified"] : ["source_unverified"],
      })).error).toBeNull();
      expect((await service.from("card_images").insert({ card_id: cardId, image_id: id, user_id })).error).toBeNull();
    }
    await render.close();
    await page.goto("/");
    await page.getByLabel("電子郵件").fill(email);
    await page.getByLabel("密碼").fill(password);
    await page.getByRole("button", { name: "登入", exact: true }).click();
    await page.getByRole("button", { name: "待處理", exact: true }).click();
    const review = page.getByRole("region", { name: "待審草稿" });
    await expect(review.getByRole("checkbox", { name: /^選取草稿/ })).toHaveCount(30);
    const start = performance.now();
    await review.getByRole("button", { name: "選取本頁" }).click();
    await review.getByRole("button", { name: "預覽確認（30）" }).click();
    const preview = review.getByRole("region", { name: /確認前預覽/ });
    const confirm = preview.getByRole("button", { name: "確認收藏這些卡片" });
    await expect(preview.getByText("吉祥樓餐廳 · food-01", { exact: true })).toBeVisible();
    await expect(preview.getByText("吉祥樓餐廳 · food-02", { exact: true })).toBeVisible();
    await expect(confirm).toBeDisabled();
    await preview.getByRole("checkbox", { name: /已核對這張的警示/ }).check();
    await confirm.click();
    await expect(review.getByText(/已確認 30 張草稿/)).toBeVisible();
    const elapsedMs = Math.round(performance.now() - start);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const confirmed = await service.from("cards").select("state,human_reviewed_at,category_id").eq("user_id", user_id);
    expect(confirmed.error).toBeNull();
    expect(confirmed.data).toHaveLength(30);
    expect(confirmed.data!.every((row) => row.state === "confirmed" && row.human_reviewed_at)).toBe(true);
    expect(new Set(confirmed.data!.map(({ category_id }) => category_id)).size).toBe(7);
    const sources = await service.from("card_images").select("image_id").eq("user_id", user_id);
    expect(sources.error).toBeNull();
    expect(sources.data).toHaveLength(30);
    const evidence = { width, cards: 30, elapsedMs, clicks: 4, dropdownSelections: 0,
      fullEditorsOpened: 0, confirmationErrors: 0, effectOfWarning: "blocked until acknowledged" };
    await info.attach("batch-review-metrics", { body: JSON.stringify(evidence), contentType: "application/json" });
    console.log(JSON.stringify(evidence));
  });
}

test("finds drafts past 100 and reloads a stale preview without confirming any card", async ({ page }) => {
  const url = new URL(process.env.LIVESAVE_TEST_SUPABASE_URL ?? "");
  if (url.hostname !== "127.0.0.1" || url.protocol !== "http:") throw Error("Requires loopback Supabase");
  const service = createClient(url.origin, process.env.LIVESAVE_TEST_SUPABASE_SERVICE_ROLE_KEY!);
  const email = `review-${randomUUID()}@example.com`;
  const password = randomUUID();
  const user = await service.auth.admin.createUser({ email, password, email_confirm: true });
  expect(user.error).toBeNull();
  const user_id = user.data.user!.id;
  const categories = await service.from("categories").select("id,preset_key").eq("user_id", user_id);
  expect(categories.error).toBeNull();
  const food = categories.data!.find(({ preset_key }) => preset_key === "food")!.id;
  const other = categories.data!.find(({ preset_key }) => preset_key === "other")!.id;
  const cards = Array.from({ length: 102 }, (_, index) => ({
    id: randomUUID(), user_id, category_id: index < 2 ? food : other,
    state: "draft", title: `草稿 ${index}`, created_at: new Date(Date.UTC(2025, 0, 1, 0, index)).toISOString(),
  }));
  expect((await service.from("cards").insert(cards)).error).toBeNull();
  const imageId = randomUUID();
  expect((await service.from("images").insert({
    id: imageId, user_id, sha256: "a".repeat(64), mime_type: "image/png", byte_size: 10,
  })).error).toBeNull();
  expect((await service.from("card_images").insert({
    card_id: cards[1].id, image_id: imageId, user_id,
  })).error).toBeNull();

  await page.goto("/");
  await page.getByLabel("電子郵件").fill(email);
  await page.getByLabel("密碼").fill(password);
  await page.getByRole("button", { name: "登入", exact: true }).click();
  await page.getByRole("button", { name: "待處理", exact: true }).click();
  const review = page.getByRole("region", { name: "待審草稿" });
  await expect(review.getByRole("checkbox", { name: /^選取草稿/ })).toHaveCount(50);
  await review.getByRole("button", { name: "下一頁" }).click();
  await expect(review.getByText("第 2 頁")).toBeVisible();
  await review.getByRole("button", { name: "下一頁" }).click();
  await expect(review.getByRole("checkbox", { name: /^選取草稿/ })).toHaveCount(2);
  await review.getByLabel("待確認類別").selectOption({ label: "美食" });
  await expect(review.getByRole("checkbox", { name: /^選取草稿/ })).toHaveCount(2);
  await review.getByRole("button", { name: "選取本頁" }).click();
  await review.getByRole("button", { name: "預覽確認（2）" }).click();
  const preview = review.getByRole("region", { name: /確認前預覽/ });
  const confirm = preview.getByRole("button", { name: "確認收藏這些卡片" });
  await expect(confirm).toBeDisabled();
  await preview.getByRole("checkbox", { name: /這張沒有來源圖/ }).check();
  await preview.getByRole("checkbox", { name: /這張來源圖無法開啟/ }).check();
  expect((await service.from("cards").update({ title: "其他分頁已更新" }).eq("id", cards[1].id)).error).toBeNull();
  await confirm.click();
  await expect(preview).toHaveCount(0);
  await expect(review.getByText("其他分頁已更新", { exact: true })).toBeVisible();
  const unchanged = await service.from("cards").select("state").in("id", cards.slice(0, 2).map(({ id }) => id));
  expect(unchanged.error).toBeNull();
  expect(unchanged.data).toEqual([{ state: "draft" }, { state: "draft" }]);

  await review.getByRole("button", { name: "預覽確認（2）" }).click();
  await expect(confirm).toBeDisabled();
  await expect(preview.getByRole("checkbox", { name: /仍要收藏/ })).toHaveCount(2);
  await preview.getByRole("button", { name: "返回檢查" }).click();
  await review.getByLabel("待處理項目的新類別").selectOption({ label: "其他" });
  await review.getByRole("button", { name: "批次改類別" }).click();
  await expect(review.getByText("已重新分類 2 張草稿。")).toBeVisible();
  await expect(review.getByRole("checkbox", { name: /^選取草稿/ })).toHaveCount(0);
  const reclassified = await service.from("cards").select("category_id,state,card_images(image_id)")
    .eq("id", cards[1].id).single();
  expect(reclassified.error).toBeNull();
  expect(reclassified.data).toEqual({ category_id: other, state: "draft", card_images: [{ image_id: imageId }] });
});
