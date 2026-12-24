import { after } from "next/server";
import { afterEach, expect, test, vi } from "vitest";
import type { ImportProgress } from "@/contracts/imports";
import { configuredAnalysisWorker } from "@/server/configured-analysis-worker";
import { dispatchPageAnalysis } from "@/server/page-analysis-dispatch";

vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("@/server/configured-analysis-worker", () => ({ configuredAnalysisWorker: vi.fn() }));

const progress: ImportProgress = {
  state: "processing",
  items: [{
    index: 0, jobId: "job", imageId: "image", state: "queued", errorCode: null,
    analysis: { jobId: "job", state: "queued", errorCode: null, draftId: null, outcome: null, category: null },
  }],
};

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});

test("schedules a worker after returning owned sealed batch progress in Preview", async () => {
  vi.stubEnv("VERCEL_ENV", "preview");
  const run = vi.fn().mockResolvedValue({ status: "draft_created" });
  vi.mocked(configuredAnalysisWorker).mockReturnValue(run);

  expect(dispatchPageAnalysis(progress)).toBe(progress);
  expect(run).not.toHaveBeenCalled();
  const callback = vi.mocked(after).mock.calls[0][0] as () => Promise<void>;
  await callback();
  expect(run).toHaveBeenCalledOnce();
});

test("production analyzes from an open page only after it is switched on", () => {
  vi.stubEnv("VERCEL_ENV", "production");
  vi.mocked(configuredAnalysisWorker).mockReturnValue(vi.fn());
  vi.stubEnv("ANALYSIS_WHILE_PAGE_OPEN", "false");
  dispatchPageAnalysis(progress);
  expect(after).not.toHaveBeenCalled();
  vi.stubEnv("ANALYSIS_WHILE_PAGE_OPEN", "true");
  dispatchPageAnalysis(progress);
  expect(after).toHaveBeenCalledOnce();
});

test("skips production, unsealed batches, completed batches, and disabled workers", () => {
  vi.stubEnv("VERCEL_ENV", "production");
  dispatchPageAnalysis(progress);
  vi.stubEnv("VERCEL_ENV", "preview");
  dispatchPageAnalysis({ ...progress, state: "uploading" });
  dispatchPageAnalysis({ state: "completed", items: [] });
  vi.mocked(configuredAnalysisWorker).mockReturnValue(null);
  dispatchPageAnalysis(progress);
  expect(configuredAnalysisWorker).toHaveBeenCalledOnce();
  expect(after).not.toHaveBeenCalled();
});
