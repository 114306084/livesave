import "server-only";
import { after } from "next/server";
import type { ImportProgress } from "@/contracts/imports";
import { configuredAnalysisWorker } from "./configured-analysis-worker";

export function dispatchPageAnalysis(progress: ImportProgress): ImportProgress {
  const enabled = process.env.VERCEL_ENV === "preview" || process.env.ANALYSIS_WHILE_PAGE_OPEN === "true";
  if (!enabled || progress.state === "uploading") return progress;
  const pending = progress.items.some(({ analysis }) =>
    analysis?.state === "queued" || analysis?.state === "retry_wait" || analysis?.state === "running");
  if (!pending) return progress;

  const run = configuredAnalysisWorker();
  if (run) {
    after(async () => {
      try {
        await run();
      } catch {
        console.error("Page analysis dispatch unavailable");
      }
    });
  }
  return progress;
}
