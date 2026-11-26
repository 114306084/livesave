import { createHash, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";
import sharp from "sharp";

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
    const food = categories.data!.find(({ preset_key }) => preset_key === "food")!.id;
    for (let index = 0; index < 30; index++) {
      const id = randomUUID();
      const cardId = randomUUID();
      const bytes = await sharp({ create: { width: 18, height: 18, channels: 3, background: { r: 50 + index, g: 121, b: 80 } } }).png().toBuffer();
      expect((await service.storage.from("screenshots").upload(`${user_id}/${id}`, bytes, { contentType: "image/png" })).error).toBeNull();
      expect((await service.from("images").insert({
        id, user_id, sha256: createHash("sha256").update(bytes).digest("hex"), mime_type: "image/png", byte_size: bytes.length,
      })).error).toBeNull();
      expect((await service.from("cards").insert({
        id: cardId, user_id, state: "draft", title: `批次測試 ${String(index + 1).padStart(2, "0")}`,
        category_id: food, extracted_fields: { venue: "示範餐廳", price: null },
        review_reasons: index === 0 ? ["important_field_unclear", "source_unverified"] : ["source_unverified"],
      })).error).toBeNull();
      expect((await service.from("card_images").insert({ card_id: cardId, image_id: id, user_id })).error).toBeNull();
    }
    await page.goto("/");
    await page.getByLabel("電子郵件").fill(email);
    await page.getByLabel("密碼").fill(password);
    await page.getByRole("button", { name: "登入", exact: true }).click();
    await page.getByRole("button", { name: "待處理", exact: true }).click();
    const review = page.getByRole("region", { name: "待審草稿" });
    await expect(review.getByRole("checkbox", { name: /^選取草稿/ })).toHaveCount(30);
    const start = performance.now();
    await review.getByLabel("待確認類別").selectOption({ label: "美食" });
    await review.getByRole("button", { name: "選取此類別" }).click();
    await review.getByLabel("待處理項目的新類別").selectOption({ label: "其他" });
    await review.getByRole("button", { name: "批次改類別" }).click();
    await expect(review.getByText("已重新分類 30 張草稿。")).toBeVisible();
    await review.getByRole("button", { name: "預覽確認（30）" }).click();
    const preview = review.getByRole("region", { name: /確認前預覽/ });
    const confirm = preview.getByRole("button", { name: "確認收藏這些卡片" });
    await expect(confirm).toBeDisabled();
    await preview.getByRole("checkbox", { name: /已核對這張的警示/ }).check();
    await confirm.click();
    await expect(review.getByText(/已確認 30 張草稿/)).toBeVisible();
    const elapsedMs = Math.round(performance.now() - start);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const confirmed = await service.from("cards").select("state,human_reviewed_at,category_id").eq("user_id", user_id);
    const newCategory = categories.data!.find(({ preset_key }) => preset_key === "other")!.id;
    expect(confirmed.data).toHaveLength(30);
    expect(confirmed.data!.every((row) => row.state === "confirmed" && row.human_reviewed_at && row.category_id === newCategory)).toBe(true);
    const evidence = { width, cards: 30, elapsedMs, clicks: 5, dropdownSelections: 2,
      fullEditorsOpened: 0, confirmationErrors: 0, effectOfWarning: "blocked until acknowledged", classificationActions: 2 };
    await info.attach("batch-review-metrics", { body: JSON.stringify(evidence), contentType: "application/json" });
    console.log(JSON.stringify(evidence));
  });
}
