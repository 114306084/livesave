import "server-only";
import { after } from "next/server";
import type { ImportProgress } from "@/contracts/imports";
import { configuredAnalysisWorker } from "./configured-analysis-worker";

export function dispatchPreviewAnalysis(progress: ImportProgress): ImportProgress {
  if (process.env.VERCEL_ENV !== "preview" || progress.state === "uploading") return progress;
  const pending = progress.items.some(({ analysis }) =>
    analysis?.state === "queued" || analysis?.state === "retry_wait" || analysis?.state === "running");
  if (!pending) return progress;

  const run = configuredAnalysisWorker();
  if (run) {
    after(async () => {
      try {
        await run();
      } catch {
        console.error("Preview analysis dispatch unavailable");
      }
    });
  }
  return progress;
}
