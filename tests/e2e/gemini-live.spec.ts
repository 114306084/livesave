import { createHash, randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { createClient } from "@supabase/supabase-js";
import { expect, test, type Page } from "@playwright/test";
import sharp from "sharp";
import { analysisOutputJsonSchema, categoryFields, isAnalysisOutput } from "../../src/contracts/analysis";
import { geminiFreeModel, geminiHttpDiagnostic, geminiModelEndpoint } from "../../src/contracts/gemini";
import { imageMimeTypes, maxImageBytes } from "../../src/contracts/imports";
import { importAll } from "./sort-deck";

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
  test.setTimeout(360_000);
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

    // Read capability only. The worker below makes the single paid-sensitive
    // generation request, through the exact production provider and schema.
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

    const nav = page.getByRole("navigation", { name: "工作區" });
    await nav.getByRole("button", { name: "匯入", exact: true }).click();
    const imports = page.getByRole("region", { name: "匯入截圖" });
    const [sealed] = await Promise.all([
      page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/seal"), { timeout: 20_000 }),
      importAll(page, { name: `acceptance.${format}`, mimeType: mime, buffer: input }),
    ]);
    expect(sealed.ok()).toBe(true);
    const { items } = await sealed.json();
    expect(items.length === 1 && items[0].state === "queued").toBe(true);
    const jobId: string = items[0].jobId;

    evidence.stage = "real_gemini_generation";
    const attempts: { http: number; status: string | null; failure?: { httpStatus?: number; reason?: string; code?: string } }[] = [];
    evidence.attempts = attempts;
    let organized: string | null = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      const worker = await fetch(`${app}/api/worker/analysis`, {
        method: "POST", headers: { Authorization: `Bearer ${workerSecret}` },
        redirect: "error", signal: AbortSignal.timeout(75_000),
      }).catch(() => { throw new Error("Worker request failed"); });
      const outcome = await worker.json().catch(() => null);
      const failure = outcome?.failure;
      attempts.push({
        http: worker.status, status: outcome?.status ?? null,
        ...(failure && { failure: { httpStatus: failure.httpStatus, reason: failure.reason, code: failure.code } }),
      });
      if (!worker.ok) break;
      if (["auto_archived", "draft_created"].includes(outcome?.status)) {
        organized = outcome.status;
        break;
      }
      if (outcome?.status !== "failure_recorded" || attempt === 2) break;
      const wait = await service.from("analysis_jobs").select("state,next_attempt_at").eq("id", jobId).single();
      if (wait.error || wait.data?.state !== "retry_wait") break;
      const pause = Date.parse(wait.data.next_attempt_at) - Date.now() + 1_000;
      if (!Number.isFinite(pause) || pause > 130_000) break;
      await delay(Math.max(0, pause));
    }
    if (!organized) throw new Error("Worker did not create a card");
    const automatic = organized === "auto_archived";
    evidence.automatic = automatic;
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
    const library = page.getByRole("region", { name: "收藏庫" });
    const revisedTitle = `驗收修正 ${randomUUID()}`;
    await expect(imports.getByRole("group", { name: "整理結果" })).toBeVisible();
    if (automatic) {
      await imports.getByRole("button", { name: "看收藏庫" }).click();
      await library.getByRole("button").filter({ has: page.getByText(extraction.title, { exact: true }) }).click();
      await library.getByRole("button", { name: "編輯", exact: true }).click();
      await library.getByLabel("卡片標題").fill(revisedTitle);
      await library.getByRole("button", { name: "儲存卡片" }).click();
    } else {
      await imports.getByText("每張的詳細資料").click();
      await imports.getByRole("button", { name: "核對這張" }).click();
      const review = page.getByRole("region", { name: "待審草稿" });
      await expect(review.getByRole("img", { name: "來源截圖 1" })).toBeVisible();
      await review.getByRole("button", { name: "編輯", exact: true }).click();
      await review.getByLabel("卡片標題").fill(revisedTitle);
      await review.getByRole("button", { name: "確認並收藏" }).click();
      await nav.getByRole("button", { name: "收藏庫", exact: true }).click();
    }
    await library.getByLabel("搜尋收藏").fill(revisedTitle);
    await expect(library.getByRole("button", { name: revisedTitle, exact: false })).toBeVisible();
    await page.getByRole("button", { name: "登出" }).click();
    await signIn(page, email, password);
    await library.getByLabel("搜尋收藏").fill(revisedTitle);
    await library.getByRole("button", { name: revisedTitle, exact: false }).click();
    await expect(library.getByRole("img", { name: "來源截圖 1" })).toBeVisible();
    const stored = await service.from("cards").select("state,title,archive_method").eq("origin_job_id", jobId).single();
    expect(stored.data?.state === "confirmed" && stored.data.title === revisedTitle).toBe(true);
    expect(stored.data?.archive_method).toBe(automatic ? "automatic" : "manual");
    evidence.stage = "complete";
  } finally {
    await writeFile(testInfo.outputPath("gemini-evidence.json"), JSON.stringify(evidence, null, 2) + "\n", { mode: 0o600 });
  }
});
