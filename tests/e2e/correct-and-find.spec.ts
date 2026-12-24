import { createHash, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";
import sharp from "sharp";
import { categoryFields, type PresetCategory } from "../../src/contracts/analysis";
import { categoryNames } from "../../src/contracts/organization";
import { go } from "./navigation";

test.use({ viewport: { width: 390, height: 844 } });
test.skip(process.env.LIVESAVE_VERIFY_LOCAL_SUPABASE !== "1", "Requires disposable local Supabase");

// Controlled drafts. This checks the correction workflow, not the accuracy of any model output.
test("corrects a misfiled draft in view, moves to the next one and finds it again", async ({ page }) => {
  const url = new URL(process.env.LIVESAVE_TEST_SUPABASE_URL ?? "");
  if (url.hostname !== "127.0.0.1" || url.protocol !== "http:") throw Error("Requires loopback Supabase");
  const db = createClient(url.origin, process.env.LIVESAVE_TEST_SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
  const email = `correct-${randomUUID()}@example.com`;
  const password = randomUUID();
  const account = await db.auth.admin.createUser({ email, password, email_confirm: true });
  expect(account.error).toBeNull();
  const user_id = account.data.user!.id;
  const categories = await db.from("categories").select("id,preset_key").eq("user_id", user_id);
  expect(categories.error).toBeNull();
  const other = categories.data!.find(({ preset_key }) => preset_key === "other")!.id;
  const cards = Array.from({ length: 30 }, (_, index) => ({
    id: randomUUID(), user_id, category_id: other, state: "draft", title: `草稿 ${index}`,
    extracted_fields: { notes: index === 21 ? "長筆記內容。".repeat(150) : `貼文 ${index}` }, review_reasons: ["source_unverified"],
    created_at: new Date(Date.UTC(2025, 0, 1, 0, 60 - index)).toISOString(),
  }));
  expect((await db.from("cards").insert(cards)).error).toBeNull();
  // A discarded draft must leave its original image behind.
  const image = await sharp({ create: { width: 390, height: 844, channels: 3, background: "#a44" } }).png().toBuffer();
  const imageId = randomUUID();
  expect((await db.storage.from("screenshots").upload(`${user_id}/${imageId}`, image, { contentType: "image/png" })).error).toBeNull();
  expect((await db.from("images").insert({
    id: imageId, user_id, sha256: createHash("sha256").update(image).digest("hex"), mime_type: "image/png", byte_size: image.length,
  })).error).toBeNull();
  expect((await db.from("card_images").insert([20, 22].map((index) => ({ card_id: cards[index].id, image_id: imageId, user_id })))).error).toBeNull();

  await page.goto("/");
  await page.getByLabel("電子郵件").fill(email);
  await page.getByLabel("密碼").fill(password);
  await page.getByRole("button", { name: "登入", exact: true }).click();
  await go(page, "確認");
  const review = page.getByRole("region", { name: "等你確認" });
  await review.getByRole("button", { name: /^草稿 20/ }).click();
  const editor = page.getByRole("region", { name: "核對草稿" });
  await expect(editor.getByRole("img", { name: "來源截圖 1" })).toBeInViewport();
  const heading = (title: string) => editor.getByRole("heading", { name: title, exact: true });
  await expect(heading("草稿 20")).toBeInViewport();
  await expect(editor.getByRole("button", { name: "確認並收藏" })).toBeInViewport();
  await editor.getByRole("button", { name: "編輯", exact: true }).click();

  const fieldNames = () => editor.locator('[name^="field:"]').evaluateAll((inputs) =>
    inputs.map((input) => input.getAttribute("name")!.slice("field:".length)));
  for (const key of Object.keys(categoryFields) as PresetCategory[]) {
    await editor.getByLabel("主類別").selectOption({ label: categoryNames[key] });
    expect(await fieldNames()).toEqual(expect.arrayContaining([...categoryFields[key]]));
  }
  await editor.getByLabel("主類別").selectOption({ label: "美食" });
  await expect(editor.getByRole("group", { name: "原類別留下的內容" }).getByLabel("筆記")).toHaveValue("貼文 20");
  await editor.getByLabel("店家").fill("小日子咖啡");
  await editor.getByLabel("地址").fill("臺北市大安區示範路1號");
  await editor.getByRole("button", { name: "重新載入圖片" }).click();
  await expect(editor.getByLabel("店家")).toHaveValue("小日子咖啡");
  await editor.getByRole("button", { name: "確認並收藏" }).click();

  await expect(heading("草稿 21")).toBeInViewport();
  // The decision stays in reach however long the notes are.
  await expect(editor.getByRole("button", { name: "確認並收藏" })).toBeInViewport();
  await editor.getByRole("button", { name: "編輯", exact: true }).click();
  // Long notes stay readable in the editor without stretching the list.
  expect((await editor.locator('[name="field:notes"]').boundingBox())!.height).toBeGreaterThan(150);
  expect((await review.getByRole("button", { name: /^草稿 21/ }).boundingBox())!.height).toBeLessThan(160);
  await editor.getByRole("button", { name: "不改了，回到內容" }).click();
  page.once("dialog", (dialog) => dialog.dismiss());
  await editor.getByRole("button", { name: "不收藏" }).click();
  await expect(heading("草稿 21")).toBeVisible();
  await review.getByRole("button", { name: /^草稿 22/ }).click();
  page.once("dialog", (dialog) => dialog.accept());
  await editor.getByRole("button", { name: "不收藏" }).click();
  await expect(heading("草稿 23")).toBeVisible();
  await review.getByRole("checkbox", { name: "選取草稿 草稿 25", exact: true }).check();
  await review.getByRole("checkbox", { name: "選取草稿 草稿 26", exact: true }).check();
  page.once("dialog", (dialog) => dialog.accept());
  await review.getByRole("button", { name: "不收藏所選" }).click();
  await expect(review.getByRole("status")).toHaveText("已略過 2 張，不會加入收藏庫。");
  await expect(heading("草稿 23")).toBeVisible();
  const kept = await db.from("cards").select("title").eq("user_id", user_id);
  expect(kept.data).toHaveLength(27);
  expect(kept.data!.map(({ title }) => title)).not.toEqual(expect.arrayContaining(["草稿 22"]));
  await review.getByRole("button", { name: /^草稿 24/ }).click();
  page.once("dialog", (dialog) => dialog.accept());
  await review.getByRole("button", { name: "不收藏", exact: true }).click();
  await expect(heading("草稿 27")).toBeVisible();
  await review.getByRole("button", { name: /^草稿 21/ }).click();
  await expect(heading("草稿 21")).toBeVisible();
  await editor.getByRole("button", { name: "確認並收藏" }).click();
  await expect(heading("草稿 23")).toBeVisible();
  expect((await db.from("cards").select("state,human_reviewed_at").eq("id", cards[21].id).single()).data)
    .toEqual({ state: "confirmed", human_reviewed_at: expect.any(String) });
  await editor.getByRole("button", { name: "稍後處理" }).click();
  await expect(editor).toHaveCount(0);
  await expect(review.getByRole("button", { name: /^草稿 23/ })).toBeInViewport();
  expect((await db.from("images").select("id").eq("id", imageId)).data).toHaveLength(1);
  expect((await db.storage.from("screenshots").download(`${user_id}/${imageId}`)).error).toBeNull();
  const saved = await db.from("cards").select("state,extracted_fields").eq("id", cards[20].id).single();
  expect(saved.data).toEqual({ state: "confirmed", extracted_fields: {
    notes: "貼文 20", venue: "小日子咖啡", address: "臺北市大安區示範路1號", dish: null, price: null, url: null, extraInfo: null, kind: null,
  } });

  await go(page, "今天");
  const library = page.getByRole("region", { name: "收藏庫" });
  const match = library.getByRole("button", { name: /草稿 20/ });
  await page.getByLabel("搜尋收藏").fill("price");
  await expect(library.getByText("沒有符合的收藏。")).toBeVisible();
  for (const keyword of ["台北 咖啡", "咖啡 臺北"]) {
    await page.getByLabel("搜尋收藏").fill(keyword);
    await expect(match).toBeVisible();
  }
  await match.click();
  await expect(library.getByRole("region", { name: "收藏內容" }).getByRole("heading", { name: "草稿 20" })).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await library.getByRole("button", { name: "關閉" }).click();

  // A place and a kind narrow the list together, and cards without a place stay reachable.
  const places = library.getByRole("group", { name: "地點" });
  await page.getByLabel("搜尋收藏").fill("臺北的咖啡廳");
  await expect(match).toBeVisible();
  await page.getByLabel("搜尋收藏").fill("台南的美食");
  await expect(library.getByText("沒有符合的收藏。")).toBeVisible();
  await page.getByLabel("搜尋收藏").fill("");
  await library.getByRole("group", { name: "類別篩選" }).getByRole("button", { name: "美食" }).click();
  await places.getByRole("button", { name: "台北 1" }).click();
  await library.getByRole("group", { name: "種類" }).getByRole("button", { name: "咖啡廳 1" }).click();
  await expect(library.getByRole("heading", { name: "台北的咖啡廳" })).toBeVisible();
  await expect(match).toBeVisible();

  // The back button closes the card first, then the list. A reload keeps the place.
  const cafeHeading = library.getByRole("heading", { name: "台北的咖啡廳" });
  await match.click();
  await expect(library.getByRole("region", { name: "收藏內容" })).toBeVisible();
  await page.goBack();
  await expect(cafeHeading).toBeVisible();
  await page.reload();
  await expect(cafeHeading).toBeVisible();
  await page.goBack();
  await expect(cafeHeading).toHaveCount(0);
  await expect(library.getByRole("button", { name: /看全部/ })).toBeVisible();

  // A place in the search words replaces the place picked before.
  await library.getByRole("group", { name: "類別篩選" }).getByRole("button", { name: "美食" }).click();
  await places.getByRole("button", { name: "台北 1" }).click();
  await page.getByLabel("搜尋收藏").fill("台南的美食");
  await expect(library.getByText("沒有符合的收藏。")).toBeVisible();
  await expect(library.getByRole("heading", { name: /台北/ })).toHaveCount(0);
  await go(page, "今天");

  // Cards the AI saved by itself wait in their own list, one at a time.
  const automatic = await db.from("cards").insert(["甲店", "乙店"].map((title, index) => ({
    user_id, category_id: categories.data!.find(({ preset_key }) => preset_key === "food")!.id, state: "confirmed", title,
    extracted_fields: { venue: title }, archive_method: "automatic", archived_at: new Date().toISOString(), created_at: new Date(Date.UTC(2025, 0, 2, 0, 5 - index)).toISOString(),
  }))).select("id,title");
  expect(automatic.error).toBeNull();
  await go(page, "確認");
  const verify = page.getByRole("region", { name: /^還沒核對/ });
  await verify.getByRole("button", { name: "開始核對" }).click();
  await expect(verify.getByRole("heading", { name: "甲店" })).toBeVisible();
  await verify.getByRole("button", { name: "跳過" }).click();
  await expect(verify.getByRole("heading", { name: "乙店" })).toBeVisible();
  await verify.getByRole("button", { name: "內容沒問題" }).click();
  await verify.getByRole("button", { name: "再看一次跳過的" }).click();
  await verify.getByRole("button", { name: "內容沒問題" }).click();
  await expect(verify).toHaveCount(0);
  const checked = await db.from("cards").select("human_reviewed_at").in("id", automatic.data!.map(({ id }) => id));
  expect(checked.data!.every(({ human_reviewed_at }) => human_reviewed_at)).toBe(true);

  await go(page, "加截圖");
  const imports = page.getByRole("region", { name: "加截圖" });
  const files = await Promise.all(Array.from({ length: 9 }, async (_, index) => ({
    name: `ok-${index}.png`, mimeType: "image/png",
    buffer: await sharp({ create: { width: 8, height: 8, channels: 3, background: { r: index, g: 9, b: 200 } } }).png().toBuffer(),
  })));
  files.splice(4, 0, { name: "IMG_2.HEIC", mimeType: "image/heic", buffer: Buffer.from("x") });
  await imports.getByLabel("選擇截圖").setInputFiles(files);

  const deck = page.getByRole("region", { name: /挑照片|挑完了/ });
  await deck.getByText("有 1 張無法匯入").click();
  await expect(deck.getByText("IMG_2.HEIC（只支援 PNG、JPEG 或 WebP）")).toBeVisible();
  await deck.getByText("有 1 張無法匯入").click();
  const swipe = async (distance: number) => {
    const box = await deck.getByRole("img", { name: /^第 / }).locator("..").boundingBox();
    if (!box) throw new Error("No photo to swipe");
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + distance, box.y + box.height / 2, { steps: 5 });
    await page.mouse.up();
  };
  await swipe(-150);
  await expect(deck.getByText("2 / 9")).toBeVisible();
  await swipe(30);
  await expect(deck.getByText("2 / 9")).toBeVisible();
  await swipe(150);
  await expect(deck.getByText("3 / 9")).toBeVisible();
  await deck.getByRole("button", { name: "美食" }).click();
  await page.keyboard.press("ArrowLeft");
  await expect(deck.getByText("5 / 9")).toBeVisible();
  await deck.getByRole("button", { name: "上一張" }).click();
  await deck.getByRole("button", { name: "課堂筆記" }).click();
  await deck.getByRole("button", { name: "＋ 新增類別" }).click();
  await deck.getByLabel("新類別名稱").fill("約會");
  await page.keyboard.press("ArrowLeft");
  await expect(deck.getByText("5 / 9")).toBeVisible();
  await deck.getByRole("button", { name: "新增並留下" }).click();
  await expect(deck.getByText("6 / 9")).toBeVisible();
  await deck.getByRole("button", { name: "約會" }).click();
  for (let index = 7; index <= 9; index += 1) {
    await expect(deck.getByText(`${index} / 9`)).toBeVisible();
    await page.keyboard.press("ArrowRight");
  }
  await expect(deck.getByText("留下 8 張，不要 1 張。")).toBeVisible();
  expect((await db.from("analysis_jobs").select("id").eq("user_id", user_id)).data).toEqual([]);
  await deck.getByRole("button", { name: "開始整理 8 張" }).click();

  await expect(imports.getByRole("alert")).toContainText("IMG_2.HEIC（只支援 PNG、JPEG 或 WebP）");
  await expect(imports.getByText("已整理 0 / 8 張")).toBeVisible();
  await expect.poll(async () => (await db.from("analysis_jobs").select("id").eq("user_id", user_id).eq("state", "queued")).data?.length).toBe(8);
  const jobs = await db.from("analysis_jobs").select("original_filename,chosen_category,chosen_category_id").eq("user_id", user_id).order("item_index");
  const { data: custom } = await db.from("categories").select("id").eq("user_id", user_id).eq("name", "約會").single();
  expect(jobs.data?.map((job) => [job.original_filename, job.chosen_category ?? job.chosen_category_id])).toEqual([
    ["ok-1.png", null], ["ok-2.png", "food"], ["ok-3.png", "class_notes"],
    ["ok-4.png", custom?.id], ["ok-5.png", custom?.id],
    ...[6, 7, 8].map((index) => [`ok-${index}.png`, null]),
  ]);
  expect((await db.from("analysis_jobs").delete().eq("user_id", user_id)).error).toBeNull();
});
