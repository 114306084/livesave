import type { ImportItemProgress } from "./imports";

const labels = {
  awaiting_upload: "等待上傳", queued: "排隊中", running: "分析中", retry_wait: "等待重試",
  succeeded: "未收藏", failed: "處理失敗", duplicate: "完全重複",
  quota: "等待免費額度", archived: "已收藏", review: "要你看",
} as const;

export function itemProgressLabel(item: ImportItemProgress) {
  const { analysis, state, errorCode } = item;
  const effective = analysis?.state ?? state;
  const code = analysis?.errorCode ?? errorCode;
  const key = effective === "retry_wait" && code === "provider_rate_limited" ? "quota"
    : effective === "succeeded" && analysis?.draftId ? "review"
      : effective === "succeeded" && analysis?.cardState === "confirmed" ? "archived" : effective;
  return state === "duplicate" && effective !== "duplicate" ? `${labels.duplicate} · ${labels[key]}` : labels[key];
}

export const batchStates = {
  awaiting_upload: "等待上傳", queued: "排隊中", running: "分析中", retry_wait: "等待重試",
  quota: "等待免費額度", automatic: "已收藏，未核對", archived: "已收藏",
  review: "要你看", duplicate: "完全重複", failed: "處理失敗", succeeded: "未收藏",
} as const;

export function primaryBatchState(item: ImportItemProgress): keyof typeof batchStates {
  if (item.state === "duplicate") return "duplicate";
  const state = item.analysis?.state ?? item.state;
  if (state === "retry_wait" && (item.analysis?.errorCode ?? item.errorCode) === "provider_rate_limited") return "quota";
  if (state !== "succeeded") return state;
  if (item.analysis?.draftId) return "review";
  if (item.analysis?.cardState === "confirmed") return item.analysis.outcome === "automatic" ? "automatic" : "archived";
  return "succeeded";
}

/** Matches the default interval between free-tier Gemini requests. */
export const secondsPerImage = 10;
