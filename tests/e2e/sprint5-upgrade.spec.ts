import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { expect, test, type Page } from "@playwright/test";
import sharp from "sharp";
import { isAnalysisOutput } from "../../src/contracts/analysis";
import { organizationReasons } from "../../src/contracts/organization";
import { importAll } from "./sort-deck";

const legacyUrl = process.env.LIVESAVE_UPGRADE_LEGACY_URL;
test.skip(!legacyUrl, "Requires a disposable pre-Sprint 5 Supabase and a legacy app build");

function loopback(value: string | undefined, protocol: string) {
  const url = new URL(value ?? "");
  if (url.hostname !== "127.0.0.1" || url.protocol !== protocol) {
    throw new Error("The upgrade rehearsal requires loopback-only services");
  }
  return url;
}

test("in-place upgrade and application-only recovery preserve old and new cards", async ({ page }) => {
  test.setTimeout(120_000);
  const legacy = loopback(legacyUrl, "http:");
  const api = loopback(process.env.LIVESAVE_TEST_SUPABASE_URL, "http:");
  const db = loopback(process.env.LIVESAVE_UPGRADE_DATABASE_URL, "postgresql:");
  const key = process.env.LIVESAVE_TEST_SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error("Missing disposable Supabase service key");
  const service = createClient(api.href, key, {
    auth: { persistSession: false },
    global: { fetch: (input, init) => fetch(input, { ...init, redirect: "error" }) },
  });
  const email = `upgrade-${randomUUID()}@example.com`;
  const password = randomUUID();
  const account = await service.auth.admin.createUser({ email, password, email_confirm: true });
  expect(account.error).toBeNull();

  async function signIn(target: Page, url: string) {
    await target.goto(url);
    await target.getByLabel("電子郵件").fill(email);
    await target.getByLabel("密碼").fill(password);
    await target.getByRole("button", { name: "登入", exact: true }).click();
    await expect(target.getByRole("button", { name: "登出" })).toBeVisible();
  }

  async function uploadAndComplete(rgb: number, title: string, upgraded: boolean) {
    if (upgraded) await page.getByRole("button", { name: "匯入", exact: true }).click();
    const image = await sharp({ create: { width: 8, height: 8, channels: 3, background: { r: rgb, g: 10, b: 20 } } }).png().toBuffer();
    const sealed = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/seal"));
    const file = { name: "synthetic.png", mimeType: "image/png", buffer: image };
    if (upgraded) await importAll(page, file);
    else {
      await page.getByLabel("選擇截圖").setInputFiles(file);
      await page.getByRole("button", { name: "匯入 1 張" }).click();
    }
    expect((await sealed).ok()).toBe(true);
    const { data, error } = await service.rpc("claim_analysis_jobs", { batch_limit: 1 });
    expect(error).toBeNull();
    expect(data).toHaveLength(1);
    const output = { title, summary: "合成圖片", extraction: { category: "other", fields: { notes: "升級驗收" } } };
    if (!isAnalysisOutput(output)) throw new Error("Invalid controlled extraction");
    const args = { job_id: data[0].id, token: data[0].lease_token, output };
    const result = upgraded
      ? await service.rpc("complete_analysis_with_organization", { ...args, reasons: organizationReasons(output) })
      : await service.rpc("complete_analysis_with_draft", args);
    expect(result.error).toBeNull();
    expect(result.data).toBeTruthy();
    return result.data as string;
  }

  await signIn(page, legacy.href);
  const oldDraft = await uploadAndComplete(11, "升級前草稿", false);
  const existing = await service.from("cards").select("title, state, extracted_fields").eq("id", oldDraft).single();
  expect(existing.error).toBeNull();
  expect(existing.data?.state).toBe("draft");
  const source = await service.from("card_images").select("image_id").eq("card_id", oldDraft).single();
  expect(source.error).toBeNull();

  const migration = readFileSync("supabase/migrations/20261124000100_auto_organization.sql", "utf8");
  execFileSync("psql", ["-X", "-w", "-v", "ON_ERROR_STOP=1", "-d", db.href], {
    input: `${migration}
notify pgrst, 'reload schema';
`,
  });
  const afterUpgrade = await service.from("cards").select("title, state, extracted_fields").eq("id", oldDraft).single();
  expect(afterUpgrade.error).toBeNull();
  expect(afterUpgrade.data).toEqual(existing.data);
  const afterSource = await service.from("card_images").select("image_id").eq("card_id", oldDraft).single();
  expect(afterSource.error).toBeNull();
  expect(afterSource.data).toEqual(source.data);

  await page.getByRole("button", { name: "登出" }).click();
  await signIn(page, "/");
  const automatic = await uploadAndComplete(12, "升級後自動收藏", true);
  await page.getByRole("button", { name: "登出" }).click();
  await signIn(page, legacy.href);
  const library = page.getByRole("region", { name: "收藏庫" });
  await library.getByRole("button", { name: /升級後自動收藏/ }).click();
  await expect.poll(() => library.getByRole("img", { name: "來源截圖 1" })
    .evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(8);
  await library.getByLabel("摘要").fill("舊版儲存的摘要");
  await library.getByRole("button", { name: "儲存卡片" }).click();
  await expect(library.getByRole("status").filter({ hasText: "已儲存卡片" })).toBeVisible();
  const legacyDraft = await uploadAndComplete(13, "切回舊版後草稿", false);
  const oldWrite = await service.from("cards").select("state, archive_method").eq("id", legacyDraft).single();
  expect(oldWrite.data).toEqual({ state: "draft", archive_method: null });

  await page.getByRole("button", { name: "登出" }).click();
  await signIn(page, "/");
  await library.getByRole("button", { name: /升級後自動收藏/ }).click();
  await expect(library.getByRole("region", { name: "收藏內容" }).getByText("舊版儲存的摘要")).toBeVisible();
  await expect.poll(() => library.getByRole("img", { name: "來源截圖 1" })
    .evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(8);
  const audit = await service.from("cards").select("state, archive_method, archived_at").eq("id", automatic).single();
  expect(audit.data).toMatchObject({ state: "confirmed", archive_method: "automatic", archived_at: expect.any(String) });
});
