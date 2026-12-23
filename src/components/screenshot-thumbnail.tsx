import Image from "next/image";
import { useState } from "react";
import { presetCategories, type PresetCategory } from "@/contracts/analysis";
import { Icon } from "./icon";

/** The colour and icon of a category. A custom category shares those of 其他. */
export function categoryTone(category?: string | null): PresetCategory {
  return presetCategories.find((key) => key === category) ?? "other";
}

/** Fills its frame, skipping the status bar and the empty margin at the top of a phone screenshot. Pass an empty title when the text beside it already says what it is. */
export function ScreenshotThumbnail({ url, title, category, hasSource, compact = false, onUnavailable }: {
  url?: string; title: string; category?: string | null; hasSource: boolean; compact?: boolean; onUnavailable?: () => void;
}) {
  const [failedUrl, setFailedUrl] = useState<string>();
  const tone = categoryTone(category);
  return (
    <span className={`screenshot-thumbnail${compact ? " screenshot-thumbnail--compact" : ""}`} data-tone={tone}>
      {url && url !== failedUrl ? (
        <Image src={url} width={640} height={480} alt={title && `截圖縮圖：${title}`} unoptimized
          loading="lazy" referrerPolicy="no-referrer" onError={() => { setFailedUrl(url); onUnavailable?.(); }} />
      ) : (
        <span className="grid justify-items-center gap-1 p-2 text-center text-xs">
          <Icon name={tone} size={26} />
          {!compact && title && <span>{!hasSource ? "沒有來源截圖" : url ? "縮圖暫時無法顯示" : "載入來源縮圖…"}</span>}
        </span>
      )}
    </span>
  );
}
