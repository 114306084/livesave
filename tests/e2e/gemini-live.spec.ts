import { createHash, createHmac, randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { createClient } from "@supabase/supabase-js";
import { expect, test, type Page } from "@playwright/test";
import sharp from "sharp";
import { analysisOutputJsonSchema, categoryFields, isAnalysisOutput } from "../../src/contracts/analysis";
import { geminiFreeModel, geminiHttpDiagnostic, geminiModelEndpoint } from "../../src/contracts/gemini";
import { imageMimeTypes, maxImageBytes } from "../../src/contracts/imports";

test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });

test.skip(process.env.LIVESAVE_VERIFY_LIVE_GEMINI !== "1", "Requires explicit opt-in and a confirmed unbilled Gemini project");

function requireEnv(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}

function loopback(value: string) {
  const url = new URL(value);
  if (url.protocol !== "http:" || !["127.0.0.1", "[::1]", "localhost"].includes(url.hostname) ||
    url.origin !== value.replace(/\/$/, "")) throw new Error("An isolated loopback origin is required");
  return url.origin;
}

async function signIn(page: Page, email: string, password: string) {
  await page.getByLabel("電子郵件").fill(email);
  await page.getByLabel("密碼").fill(password);
  await page.getByRole("button", { name: "登入", exact: true }).click();
  await expect(page.getByRole("button", { name: "登出" })).toBeVisible();
}

test("live Gemini image and anyOf schema survive review and sign-in", async ({ page, baseURL }, testInfo) => {
  const automatic = process.env.LIVESAVE_LIVE_AUTO_CRON === "1";
  test.setTimeout(automatic ? 420_000 : 120_000);
  const evidence: Record<string, unknown> = {
    timestamp: new Date().toISOString(),
    model: geminiFreeModel,
    schemaSha256: createHash("sha256").update(JSON.stringify(analysisOutputJsonSchema)).digest("hex"),
    schemaBranches: analysisOutputJsonSchema.properties.extraction.anyOf.length,
    stage: "preflight",
  };

  try {
    if (process.env.GEMINI_FREE_PROJECT_CONFIRMED !== "true") {
      throw new Error("Confirm Free Tier and disabled Cloud Billing before setting GEMINI_FREE_PROJECT_CONFIRMED=true");
    }
    const apiKey = requireEnv("GEMINI_API_KEY");
    const workerSecret = requireEnv("WORKER_SECRET");
    const app = loopback(baseURL ?? "");
    const supabase = loopback(requireEnv("NEXT_PUBLIC_SUPABASE_URL"));
    const serviceKey = requireEnv("SUPABASE_SERVICE_ROLE_KEY");
    const category = requireEnv("LIVESAVE_GEMINI_EXPECT_CATEGORY");
    const expectedField = requireEnv("LIVESAVE_GEMINI_EXPECT_FIELD");
    const expectedText = requireEnv("LIVESAVE_GEMINI_EXPECT_TEXT");
    const expectedNull = process.env.LIVESAVE_GEMINI_EXPECT_NULL_FIELD;
    const fields = Object.entries(categoryFields).find(([key]) => key === category)?.[1];
    if (!fields?.some((field) => field === expectedField) || (expectedNull && !fields.some((field) => field === expectedNull))) {
      throw new Error("Expected fields must be defined for the chosen preset category");
    }

    const input = await readFile(requireEnv("LIVESAVE_GEMINI_SCREENSHOT")).catch(() => {
      throw new Error("Could not read the approved, de-identified screenshot");
    });
    if (input.length === 0 || input.length > maxImageBytes) throw new Error("Screenshot size is outside upload limits");
    const { format } = await sharp(input).metadata().catch(() => { throw new Error("Invalid screenshot"); });
    const mime = format === "jpeg" ? "image/jpeg" : `image/${format}`;
    if (!imageMimeTypes.some((value) => value === mime)) throw new Error("Unsupported screenshot type");
    evidence.imageSha256 = createHash("sha256").update(input).digest("hex");
    evidence.imageBytes = input.length;

    const uploads = [{ name: `acceptance.${format}`, mimeType: mime, buffer: input }];
    if (automatic) {
      const second = await readFile(requireEnv("LIVESAVE_LIVE_SECOND_SCREENSHOT"));
      if (!second.length || second.length > maxImageBytes || second.equals(input)) throw new Error("Use a distinct public second screenshot");
      const details = await sharp(second).metadata();
      const secondMime = details.format === "jpeg" ? "image/jpeg" : `image/${details.format}`;
      if (!imageMimeTypes.some((value) => value === secondMime)) throw new Error("Unsupported second screenshot type");
      uploads.push({ name: `acceptance-2.${details.format}`, mimeType: secondMime, buffer: second });
      evidence.secondImageSha256 = createHash("sha256").update(second).digest("hex");
    }
    evidence.trigger = automatic ? "isolated-signed-minute-tick" : "manual-bearer";
    evidence.batchSize = uploads.length;

    // Read model capabilities. Generation uses the unchanged production provider and schema.
    evidence.stage = "model_metadata";
    const model = await fetch(geminiModelEndpoint, {
      headers: { "x-goog-api-key": apiKey }, redirect: "error", signal: AbortSignal.timeout(15_000),
    }).catch(() => { throw new Error("Gemini model metadata request failed"); });
    evidence.modelMetadataHttp = model.status;
    if (!model.ok) {
      const body = await model.json().catch(() => null);
      evidence.failure = geminiHttpDiagnostic(model.status, body?.error?.message);
      throw new Error("Gemini model lookup was rejected");
    }
    const info = await model.json();
    expect(Array.isArray(info.supportedGenerationMethods) && info.supportedGenerationMethods.includes("generateContent")).toBe(true);

    evidence.stage = "sign_in_and_upload";
    const service = createClient(supabase, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: (input, init) => fetch(input, { ...init, redirect: "error" }) },
    });
    const existing = await service.from("analysis_jobs").select("id", { count: "exact", head: true })
      .in("state", ["queued", "running", "retry_wait"]);
    if (existing.error || existing.count !== 0) throw new Error("Use a fresh disposable Supabase queue");

    const email = `gemini-verification-${randomUUID()}@example.com`;
    const password = randomUUID();
    const account = await service.auth.admin.createUser({ email, password, email_confirm: true });
    if (account.error || !account.data.user) throw new Error("Could not create a test account");
    await page.goto("/");
    await signIn(page, email, password);

    const imports = page.getByRole("region", { name: "匯入截圖" });
    await imports.getByLabel("選擇截圖").setInputFiles(uploads);
    const [sealed] = await Promise.all([
      page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/seal"), { timeout: 20_000 }),
      imports.getByRole("button", { name: `匯入 ${uploads.length} 張` }).click(),
    ]);
    expect(sealed.ok()).toBe(true);
    const { items } = await sealed.json();
    expect(items.length === uploads.length && items.every(({ state }: { state: string }) => state === "queued")).toBe(true);
    const primary = (items as { index: number; jobId: string }[]).find(({ index }) => index === 0);
    if (!primary) throw new Error("The first screenshot has no analysis job");
    const jobId = primary.jobId;

    evidence.stage = "real_gemini_generation";
    const tickResults: { http: number; status: string | undefined; failure?: { httpStatus?: number; reason?: string; code?: string } }[] = [];
    evidence.ticks = tickResults;
    let completed = false;
    const cron = automatic ? requireEnv("WORKER_CRON_SECRET") : null;
    if (cron === workerSecret) throw new Error("The scheduled key must be distinct");
    for (let tick = 0; tick < (automatic ? 6 : 1); tick++) {
      if (tick) await delay(60_000 - Date.now() % 60_000 + 200);
      const ts = String(Math.floor(Date.now() / 1000));
      const headers: Record<string, string> = cron ? {
        "x-livesave-cron-time": ts,
        "x-livesave-cron-signature": createHmac("sha256", cron).update(`livesave-analysis-cron-v1:${ts}`).digest("hex"),
      } : { Authorization: `Bearer ${workerSecret}` };
      const worker = await fetch(`${app}/api/worker/analysis`, {
        method: "POST", headers, redirect: "error", signal: AbortSignal.timeout(75_000),
      }).catch(() => { throw new Error("Worker request failed"); });
      const outcome = await worker.json().catch(() => null);
      const failure = outcome?.failure;
      tickResults.push({ http: worker.status, status: outcome?.status,
        ...(failure && { failure: { httpStatus: failure.httpStatus, reason: failure.reason, code: failure.code } }),
      });
      if (outcome?.status === "paused") break;
      if (!automatic && (!worker.ok || outcome?.status !== "draft_created")) break;
      const checked = await service.from("analysis_jobs").select("state").in("id", items.map(({ jobId }: { jobId: string }) => jobId));
      if (checked.error || checked.data.some(({ state }) => state === "failed")) break;
      if (checked.data.length === items.length && checked.data.every(({ state }) => state === "succeeded")) {
        completed = true;
        break;
      }
    }
    if (!completed) throw new Error("Worker did not successfully produce drafts for the whole batch");
    const cards = await service.from("cards").select("id", { head: true, count: "exact" })
      .in("origin_job_id", items.map(({ jobId }: { jobId: string }) => jobId));
    expect(cards.count).toBe(items.length);
    evidence.draftCount = cards.count;
    evidence.anyOfAccepted = true;
    const job = await service.from("analysis_jobs").select("state,result,image_id").eq("id", jobId).single();
    if (job.error || !job.data || job.data.state !== "succeeded") throw new Error("Could not read the completed analysis");
    const extraction: unknown = job.data.result;
    evidence.schemaAccepted = isAnalysisOutput(extraction);
    if (!isAnalysisOutput(extraction)) throw new Error("Stored result failed the unchanged production schema");
    const resultFields: Record<string, string | null> = extraction.extraction.fields;
    evidence.classificationMatches = extraction.extraction.category === category;
    evidence.fieldMatches = resultFields[expectedField]?.includes(expectedText) === true;
    if (expectedNull) evidence.absentFieldIsNull = resultFields[expectedNull] === null;
    expect(evidence.classificationMatches).toBe(true);
    expect(evidence.fieldMatches).toBe(true);
    if (expectedNull) expect(evidence.absentFieldIsNull).toBe(true);

    evidence.stage = "review_confirm_search_relogin";
    await imports.getByRole("listitem").filter({ has: page.getByText(uploads[0].name, { exact: true }) })
      .getByRole("button", { name: "審核草稿" }).click();
    const review = page.getByRole("region", { name: "待審草稿" });
    await expect(review.getByRole("img", { name: "來源截圖 1" })).toBeVisible();
    const revisedTitle = `驗收修正 ${randomUUID()}`;
    await review.getByLabel("卡片標題").fill(revisedTitle);
    await review.getByRole("button", { name: "確認並收藏" }).click();
    const library = page.getByRole("region", { name: "收藏庫" });
    await library.getByLabel("搜尋收藏").fill(revisedTitle);
    await expect(library.getByRole("button", { name: revisedTitle, exact: false })).toBeVisible();
    await page.getByRole("button", { name: "登出" }).click();
    await signIn(page, email, password);
    await library.getByLabel("搜尋收藏").fill(revisedTitle);
    await library.getByRole("button", { name: revisedTitle, exact: false }).click();
    await expect(library.getByRole("img", { name: "來源截圖 1" })).toBeVisible();
    const stored = await service.from("cards").select("state,title").eq("origin_job_id", jobId).single();
    expect(stored.data?.state === "confirmed" && stored.data.title === revisedTitle).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    evidence.stage = "complete";
  } finally {
    await writeFile(testInfo.outputPath("gemini-evidence.json"), JSON.stringify(evidence, null, 2) + "\n", { mode: 0o600 });
  }
});
