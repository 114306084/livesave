import Image from "next/image";
import { useState } from "react";

const themes: Record<string, { icon: string; color: string }> = {
  class_notes: { icon: "✎", color: "lilac" },
  food: { icon: "♨", color: "peach" },
  travel: { icon: "⌖", color: "mint" },
  lodging: { icon: "⌂", color: "blue" },
  event: { icon: "✦", color: "rose" },
  shopping: { icon: "♡", color: "gold" },
  other: { icon: "◈", color: "lilac" },
};

export function categoryTheme(category?: string | null) {
  return themes[category ?? ""] ?? themes.other;
}

export function ScreenshotThumbnail({ url, title, category, hasSource, compact = false, onUnavailable }: {
  url?: string; title: string; category?: string | null; hasSource: boolean; compact?: boolean; onUnavailable?: () => void;
}) {
  const [failedUrl, setFailedUrl] = useState<string>();
  const theme = categoryTheme(category);
  return (
    <span className={`screenshot-thumbnail${compact ? " screenshot-thumbnail--compact" : ""}`} data-tone={theme.color}>
      {url && url !== failedUrl ? (
        <Image src={url} width={640} height={480} alt={`截圖縮圖：${title}`} unoptimized
          loading="lazy" referrerPolicy="no-referrer" onError={() => { setFailedUrl(url); onUnavailable?.(); }} />
      ) : (
        <span className="screenshot-placeholder">
          <span aria-hidden="true">{theme.icon}</span>
          {!compact && <span>{!hasSource ? "沒有來源截圖" : url ? "縮圖暫時無法顯示" : "載入來源縮圖…"}</span>}
        </span>
      )}
    </span>
  );
}
