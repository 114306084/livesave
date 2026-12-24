import { writeFile, mkdir } from "node:fs/promises";
import { setTimeout as pause } from "node:timers/promises";
import { chromium } from "@playwright/test";
import { expect, it, vi } from "vitest";
import { GeminiFreeProvider } from "../src/server/ai/gemini";
import { AnalysisFailure } from "../src/server/ai/provider";
import { preorganizationReasons } from "../src/contracts/organization";

vi.mock("server-only", () => ({}));

const samples = [
  { category: "food", style: "美食社群推薦", title: "麻婆豆腐", field: "dish", body: "今天推薦麻婆豆腐，配熱飯剛剛好。", absent: "price" },
  { category: "event", style: "免費講座海報", title: "週末城市速寫講座", field: "eventName", body: "2026年12月12日（六）14:00｜市民講堂｜報名至12月8日", absent: "url" },
  { category: "lodging", style: "旅人住宿分享", title: "河岸小旅館", field: "property", body: "住宿推薦｜河岸小旅館｜新北市淡水區河岸路12號", absent: "price" },
  { category: "travel", style: "旅行收藏", title: "日月潭", field: "place", body: "南投散步：日月潭環湖。可從水社出發。", absent: "dateText" },
  { category: "class_notes", style: "自然科課堂筆記", title: "光合作用", field: "topic", body: "光合作用：植物利用光能將水和二氧化碳轉化為糖，並釋放氧氣。" },
  { category: "shopping", style: "想買清單", title: "輕量摺疊傘", field: "product", body: "想買：輕量摺疊傘｜標示重量 180g｜先存下來比價", absent: "price" },
  { category: "other", style: "生活備忘", title: "洗衣標籤", field: "notes", body: "洗衣標籤：不可烘乾；平放陰乾。" },
] as const;

it("covers seven distinct lifestyle labels", () => {
  expect(new Set(samples.map(({ category }) => category)).size).toBe(7);
});

it.skipIf(process.env.LIVESAVE_VERIFY_LIFESTYLE_GEMINI !== "1")("scores real Free Tier Gemini on authored lifestyle screenshot fixtures", async () => {
  const key = process.env.GEMINI_API_KEY;
  const output = process.env.LIVESAVE_LIFESTYLE_OUTPUT;
  if (!key || process.env.GEMINI_FREE_PROJECT_CONFIRMED !== "true" || !output?.startsWith("/"))
    throw Error("Requires confirmed unbilled Gemini and isolated evidence directory");
  await mkdir(output, { recursive: true, mode: 0o700 });
  const provider = new GeminiFreeProvider(key);
  const browser = await chromium.launch();
  const results: Record<string, unknown>[] = [];
  try {
    const page = await browser.newPage({ viewport: { width: 620, height: 670 } });
    for (const sample of samples) {
      await page.setContent(`<html lang="zh-Hant"><meta charset="utf-8"><body style="font:24px system-ui,sans-serif;background:#faf1e9;color:#512f25;padding:35px"><section style="border-radius:22px;background:white;padding:36px"><div style="color:#853a2a">${sample.style}</div><h1 style="font-size:54px">${sample.title}</h1><p style="line-height:1.7">${sample.body}</p></section></body></html>`);
      const image = await page.screenshot();
      const start = performance.now();
      let stop = false;
      try {
        const response = await provider.extract({ bytes: image, mimeType: "image/png" });
        const fields: Record<string, string | null> = response.extraction.fields;
        const categoryCorrect = response.extraction.category === sample.category;
        const expectedAbsent = "absent" in sample && categoryCorrect ? fields[sample.absent] === null : null;
        results.push({
          expected: sample.category, actual: response.extraction.category, categoryCorrect,
          fieldCorrect: fields[sample.field]?.includes(sample.title) ?? false, expectedAbsent,
          needsReview: preorganizationReasons(response).length > 0, elapsedMs: Math.round(performance.now() - start),
        });
      } catch (error) {
        const failure = error instanceof AnalysisFailure ? { code: error.code, status: error.diagnostic?.httpStatus } : { code: "unexpected" };
        results.push({ expected: sample.category, failure, elapsedMs: Math.round(performance.now() - start) });
        stop = failure.status === 429;
      }
      await writeFile(`${output}/summary.json`, JSON.stringify({ planned: samples.length, results }, null, 2), { mode: 0o600 });
      if (stop) break;
      if (results.length < samples.length) await pause(15_000);
    }
  } finally { await browser.close(); }
}, 240_000);
