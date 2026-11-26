import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, type Page } from "@playwright/test";
import sharp from "sharp";
import { expect, it, vi } from "vitest";
import { independentChineseCases, traditionalChineseCases } from "./fixtures/gemini-benchmark-zh";
import { benchmarkCases } from "./fixtures/gemini-benchmark";
import { GeminiFreeProvider } from "../src/server/ai/gemini";
import { AnalysisFailure } from "../src/server/ai/provider";
import { analysisOutputJsonSchema } from "../src/contracts/analysis";
import { preorganizationReasons } from "../src/contracts/organization";
import { geminiFreeModel } from "../src/contracts/gemini";

// Bridge Next.js's server module marker in this Node-only harness.
vi.mock("server-only", () => ({}));

type Sample = (typeof benchmarkCases)[number];
type Capture = { sample: Sample; png: Buffer; sha256: string };
type Result = {
  id: string; category: string; sha256: string; latencyMs?: number;
  predicted?: string; correct?: boolean; fieldCorrect?: boolean; fieldMissing?: boolean;
  automatic?: boolean; wrongAutomatic?: boolean;
  absentFieldNull?: boolean; failure?: { code: string; status?: number; reason?: string };
};
const normalize = (value: string) => value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

it.each([["en", benchmarkCases], ["zh-tw", traditionalChineseCases]] as const)("defines three public examples per category for %s", (_, cases) => {
  expect(new Set(cases.map(({ url }) => url)).size).toBe(21);
  expect(Object.values(Object.groupBy(cases, ({ category }) => category)).map((group) => group?.length)).toEqual(Array(7).fill(3));
});

async function capture(page: Page, sample: Sample): Promise<Capture> {
  const response = await page.goto(sample.url, { waitUntil: "domcontentloaded", timeout: 20_000 });
  if (!response?.ok() || new URL(page.url()).hostname !== new URL(sample.url).hostname) throw new Error(`Source unavailable: ${sample.id}`);
  await page.locator("#firstHeading, .firstHeading").first().waitFor();
  const heading = await page.locator("#firstHeading, .firstHeading").first().innerText();
  if (!normalize(heading).includes(normalize(sample.visible))) throw new Error(`Gold value unavailable: ${sample.id}`);
  const raw = await page.screenshot({ animations: "disabled", timeout: 15_000 });
  const png = await sharp(raw).png().toBuffer();
  return { sample, png, sha256: createHash("sha256").update(png).digest("hex") };
}

it.skipIf(process.env.LIVESAVE_VERIFY_GEMINI_BENCHMARK !== "1")("measures the confirmed free project on all captured public screenshots", async () => {
  const corpus = process.env.LIVESAVE_BENCHMARK_CORPUS ?? "en";
  const cases = corpus === "zh-new" ? independentChineseCases : corpus === "zh-tw" ? traditionalChineseCases : benchmarkCases;
  const key = process.env.GEMINI_API_KEY;
  const output = process.env.LIVESAVE_BENCHMARK_OUTPUT;
  if (!key || process.env.GEMINI_FREE_PROJECT_CONFIRMED !== "true" || !output?.startsWith("/")) {
    throw new Error("Configure the confirmed free project locally and specify an absolute evidence directory");
  }
  await mkdir(output, { recursive: true, mode: 0o700 });
  const captures: Capture[] = [];
  const schemaSha256 = createHash("sha256").update(JSON.stringify(analysisOutputJsonSchema)).digest("hex");
  const previous = process.env.LIVESAVE_BENCHMARK_RESUME === "1"
    ? JSON.parse(await readFile(`${output}/summary.json`, "utf8")) as { model: string; schemaSha256: string; corpus?: string; samples: Result[] }
    : null;
  if (previous && (previous.model !== geminiFreeModel || previous.schemaSha256 !== schemaSha256 || (previous.corpus ?? "en") !== corpus)) {
    throw new Error("Resume requires the same model and schema");
  }
  const results: Result[] = previous?.samples.filter((row) => row.failure?.status !== 429) ?? [];
  const completed = new Map(results.map((row) => [row.id, row]));
  let preparationError: string | undefined;
  let stoppedForQuota = false;
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
    for (const sample of cases) {
      const prior = completed.get(sample.id);
      const record = prior ? await readFile(`${output}/${sample.id}.png`).then((png) => {
        const sha256 = createHash("sha256").update(png).digest("hex");
        if (sha256 !== prior.sha256 || prior.category !== sample.category) throw new Error("Prior screenshot or label changed");
        return { sample, png, sha256 };
      }) : await (
        process.env.LIVESAVE_BENCHMARK_USE_EXISTING_CAPTURES === "1"
          ? readFile(`${output}/${sample.id}.png`).then((png) => ({
            sample, png, sha256: createHash("sha256").update(png).digest("hex"),
          })).catch(() => capture(page, sample))
          : capture(page, sample)
      ).catch(() => null);
      if (record) {
        captures.push(record);
        await writeFile(`${output}/${sample.id}.png`, record.png, { mode: 0o600 });
      } else {
        preparationError = [preparationError, sample.id].filter(Boolean).join(",");
      }
    }
  } finally {
    await browser.close();
  }

  const provider = new GeminiFreeProvider(key);
  const checkpoint = async () => {
    await writeFile(`${output}/summary.json`, JSON.stringify({
      model: geminiFreeModel, schemaSha256, corpus, samples: results,
    }, null, 2) + "\n", { mode: 0o600 });
  };
  try {
    for (const capture of captures) {
      if (completed.has(capture.sample.id)) continue;
      if (results.length) await delay(15_000);
      const { sample, png, sha256 } = capture;
      const result: Result = { id: sample.id, category: sample.category, sha256 };
      const start = performance.now();
      try {
        const answer = await provider.extract({ bytes: png, mimeType: "image/png" });
        const fields: Record<string, string | null> = answer.extraction.fields;
        const value = fields[sample.field];
        result.predicted = answer.extraction.category;
        result.correct = result.predicted === sample.category;
        result.fieldMissing = !value?.trim();
        result.fieldCorrect = !!value && normalize(value).includes(normalize(sample.visible));
        if (sample.absent) result.absentFieldNull = fields[sample.absent] === null;
        result.automatic = preorganizationReasons(answer).length === 0;
        result.wrongAutomatic = result.automatic && (!result.correct || !result.fieldCorrect || result.absentFieldNull === false);
      } catch (error) {
        result.failure = error instanceof AnalysisFailure
          ? { code: error.code, status: error.diagnostic?.httpStatus, reason: error.diagnostic?.reason }
          : { code: "unexpected" };
        stoppedForQuota = result.failure.status === 429;
      }
      result.latencyMs = Math.round(performance.now() - start);
      results.push(result);
      await checkpoint();
      if (result.failure?.status && [400, 401, 403, 404, 429].includes(result.failure.status)) break;
    }
  } finally {
    const successful = results.filter(({ failure }) => !failure);
    const latencies = successful.map(({ latencyMs }) => latencyMs!).sort((a, b) => a - b);
    const count = (rows: Result[], key: "correct" | "fieldCorrect" | "fieldMissing") => rows.filter((row) => row[key]).length;
    const coverage = Object.fromEntries(Object.entries(Object.groupBy(results, ({ category }) => category)).map(([name, rows]) => [
      name, { attempted: rows!.length, classified: count(rows!, "correct"), correctFields: count(rows!, "fieldCorrect"), missingFields: count(rows!, "fieldMissing") },
    ]));
    const archiveScored = successful.filter((row) => row.automatic !== undefined);
    const automatic = archiveScored.filter((row) => row.automatic);
    const ratio = (numerator: number, denominator: number) => ({ numerator, denominator, percent: denominator ? 100 * numerator / denominator : null });
    const evidence = {
      model: geminiFreeModel,
      schemaSha256,
      corpus, planned: cases.length, captured: captures.length, preparationError, stoppedForQuota,
      attempted: results.length, successful: successful.length,
      requestSuccessRate: ratio(successful.length, results.length),
      classificationAccuracy: ratio(count(successful, "correct"), successful.length),
      importantFieldAccuracy: ratio(count(successful, "fieldCorrect"), successful.length),
      wrongAutomaticRate: ratio(automatic.filter((row) => row.wrongAutomatic).length, automatic.length),
      archiveScored: archiveScored.length,
      classificationCorrect: count(successful, "correct"), importantFieldCorrect: count(successful, "fieldCorrect"),
      importantFieldMissing: count(successful, "fieldMissing"),
      expectedAbsentScored: successful.filter((row) => row.absentFieldNull !== undefined).length,
      expectedAbsentCorrect: successful.filter((row) => row.absentFieldNull).length,
      automaticCoverage: ratio(automatic.length, archiveScored.length),
      p50Ms: latencies[Math.ceil(latencies.length * 0.5) - 1],
      p95Ms: latencies[Math.ceil(latencies.length * 0.95) - 1], coverage,
      samples: results,
    };
    await writeFile(`${output}/summary.json`, JSON.stringify(evidence, null, 2) + "\n", { mode: 0o600 });
  }
  expect(captures.length, "Complete public source capture").toBe(cases.length);
  expect(results.length, "See the sanitized evidence for provider failures").toBe(cases.length);
}, 1_500_000);
