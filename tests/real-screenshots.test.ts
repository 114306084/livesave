import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { setTimeout as pause } from "node:timers/promises";
import { expect, it, vi } from "vitest";
import type { AnalysisOutput } from "../src/contracts/analysis";
import { organizationReasons } from "../src/contracts/organization";
import { GeminiFreeProvider } from "../src/server/ai/gemini";
import { AnalysisFailure } from "../src/server/ai/provider";
import { scoreCase, type LabelledCase } from "./support/screenshot-score";

vi.mock("server-only", () => ({}));

const label: LabelledCase = {
  id: "sample", file: "sample.png", sha256: "", reason: "想買", categories: ["shopping"],
  fields: { product: [["造型相機"], ["mini", "camera"]], price: [["485"]] },
  empty: ["url"], reject: { price: ["377"] }, find: ["相機", "TOPSON"],
};
const output = (fields: object, category = "shopping") =>
  ({ title: "兒童相機", summary: "", extraction: { category, fields } }) as unknown as AnalysisOutput;

it("scores labelled fields, invented values and prices taken from an advert", () => {
  expect(scoreCase(label, output({ product: "ＴＯＰＳＯＮ 造型 相機", price: "$485", url: null }))).toEqual({
    category: "shopping", categoryCorrect: true, fields: { product: true, price: true }, wrongPart: [], invented: [], notFindable: [],
  });
  expect(scoreCase(label, output({ product: "Mini toy camera", price: "$485，VIP $377", url: "shopee.tw" }))).toMatchObject({
    fields: { product: true, price: false }, wrongPart: ["price"], invented: ["url"], notFindable: ["TOPSON"],
  });
  expect(scoreCase(label, output({ notes: "相機" }, "other"))).toMatchObject({
    categoryCorrect: false, fields: { product: false, price: false }, invented: [],
  });
});

// Images, labels and results stay outside the repository because they come from a personal photo library.
it.skipIf(process.env.LIVESAVE_VERIFY_REAL_SCREENSHOTS !== "1")("measures real phone screenshots on the confirmed free project", async () => {
  const directory = process.env.LIVESAVE_REAL_SCREENSHOTS;
  const key = process.env.GEMINI_API_KEY;
  if (!key || process.env.GEMINI_FREE_PROJECT_CONFIRMED !== "true" || !directory?.startsWith("/")) {
    throw new Error("Requires the confirmed unbilled Gemini project and an absolute screenshot directory");
  }
  const cases = JSON.parse(await readFile(`${directory}/cases.json`, "utf8")) as LabelledCase[];
  const images = await Promise.all(cases.map(async ({ id, file, sha256 }) => {
    const bytes = await readFile(`${directory}/${file}`);
    if (createHash("sha256").update(bytes).digest("hex") !== sha256) throw new Error(`Image changed since it was labelled: ${id}`);
    return bytes;
  }));
  const provider = new GeminiFreeProvider(key);
  const results: Record<string, unknown>[] = [];
  const resultFile = `${directory}/results-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  let requests = 0;

  run: for (const [index, item] of cases.entries()) {
    // Same three attempts as the worker, with shorter waits.
    for (let attempt = 1; attempt <= 3; attempt++) {
      if (requests++) await pause(15_000);
      const start = performance.now();
      try {
        const answer = await provider.extract({ bytes: images[index], mimeType: "image/png" });
        results.push({
          id: item.id, attempts: attempt, elapsedMs: Math.round(performance.now() - start),
          score: scoreCase(item, answer), warnings: organizationReasons(answer), output: answer,
        });
        break;
      } catch (error) {
        if (!(error instanceof AnalysisFailure)) throw error;
        const retryable = ["provider_timeout", "provider_unavailable"].includes(error.code);
        if (attempt === 3 || !retryable) {
          results.push({ id: item.id, attempts: attempt, failure: { code: error.code, status: error.diagnostic?.httpStatus } });
          if (error.code === "provider_rate_limited" || [400, 401, 403, 404].includes(error.diagnostic?.httpStatus ?? 0)) break run;
          break;
        }
      } finally {
        await writeFile(resultFile, JSON.stringify({ planned: cases.length, requests, results }, null, 2), { mode: 0o600 });
      }
    }
  }
  await writeFile(resultFile, JSON.stringify({ planned: cases.length, requests, results }, null, 2), { mode: 0o600 });
  expect(results, `See ${resultFile}`).toHaveLength(cases.length);
}, 3_600_000);
