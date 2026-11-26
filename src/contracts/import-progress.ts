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
