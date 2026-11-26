import type { ImportItemProgress } from "./imports";

const labels = {
  awaiting_upload: "等待上傳", queued: "排隊中", running: "分析中", retry_wait: "等待重試",
  succeeded: "分析完成", failed: "處理失敗", duplicate: "完全重複",
  quota: "配額暫停", archived: "已收藏", review: "待確認",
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
  quota: "配額暫停", automatic: "已自動收藏", archived: "人工收藏",
  review: "待人工確認", duplicate: "完全重複", failed: "處理失敗", succeeded: "分析完成",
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
