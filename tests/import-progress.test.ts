import { expect, it } from "vitest";
import type { CanonicalAnalysis, ImportItemProgress } from "../src/contracts/imports";
import { itemProgressLabel } from "../src/contracts/import-progress";

const analysis = (patch: Partial<CanonicalAnalysis>): CanonicalAnalysis => ({
  jobId: "canonical", state: "succeeded", errorCode: null, draftId: null, outcome: null, category: null, ...patch,
});
const item = (patch: Partial<ImportItemProgress>): ImportItemProgress => ({
  index: 0, jobId: "batch-item", state: "succeeded", imageId: null, errorCode: null, analysis: null, ...patch,
});

it("distinguishes archival, review and provider failure, including reused originals", () => {
  expect(itemProgressLabel(item({ state: "awaiting_upload" }))).toBe("等待上傳");
  expect(itemProgressLabel(item({ state: "queued" }))).toBe("排隊中");
  expect(itemProgressLabel(item({ state: "running" }))).toBe("分析中");
  expect(itemProgressLabel(item({ analysis: analysis({ draftId: "draft" }) }))).toBe("要你看");
  expect(itemProgressLabel(item({ analysis: analysis({ cardState: "confirmed", outcome: "review" }) }))).toBe("已收藏");
  expect(itemProgressLabel(item({ analysis: analysis({ cardState: null, outcome: "review" }) }))).toBe("未收藏");
  expect(itemProgressLabel(item({ analysis: analysis({ state: "retry_wait", errorCode: "provider_rate_limited" }) }))).toBe("等待免費額度");
  expect(itemProgressLabel(item({ state: "duplicate", analysis: analysis({ state: "failed" }) }))).toBe("完全重複 · 處理失敗");
});
