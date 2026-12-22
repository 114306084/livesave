import Image from "next/image";
import { useEffect, useState } from "react";
import type { PresetCategory } from "@/contracts/analysis";
import { editableFields, isUnverified } from "@/contracts/organization";
import { DraftEditor, fieldLabels, loadReview, scrollToDetails, type ReviewData } from "./review-panel";
import { SmartActions } from "./smart-actions";
import type { BrowserSupabase } from "./workspace";

/** Shows a saved card for reading. The form only appears when the person asks to edit. */
export function CardReader({ client, id, onChanged }: {
  client: BrowserSupabase; id: string; onChanged: (message: string) => void;
}) {
  const [card, setCard] = useState<ReviewData | null>(null);
  const [editing, setEditing] = useState(false);
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const loaded = card !== null;

  useEffect(() => {
    const abort = new AbortController();
    loadReview(client, id, "confirmed", abort.signal).then((data) => {
      if (abort.signal.aborted) return;
      setCard(data);
      setFailure("");
    }).catch((error: unknown) => {
      if (!abort.signal.aborted) setFailure(error instanceof Error ? error.message : "無法載入這張卡片。");
    });
    return () => abort.abort();
  }, [client, id, refresh]);

  useEffect(() => { scrollToDetails(); }, [loaded, editing]);

  function changed(message: string) {
    setRefresh((current) => current + 1);
    onChanged(message);
  }

  async function markVerified() {
    setBusy(true);
    // The database records the time of any write by the owner to a saved card.
    const { data, error } = await client.from("cards").update({ state: "confirmed" })
      .eq("id", id).eq("state", "confirmed").select("id").maybeSingle();
    setBusy(false);
    if (error || !data) setFailure("無法更新這張卡片，請重新整理後再試。");
    else changed("已標示為核對過。");
  }

  if (editing) {
    return <>
      <button type="button" className="button-secondary mt-3" onClick={() => setEditing(false)}>不改了，回到內容</button>
      <DraftEditor client={client} id={id} state="confirmed" onSaved={() => {
        setEditing(false);
        changed("已儲存卡片。");
      }} />
    </>;
  }

  if (!card) {
    return failure
      ? <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
        <p role="alert" className="text-red-800">{failure}</p>
        <button type="button" className="button-secondary" onClick={() => setRefresh((current) => current + 1)}>重試</button>
      </div>
      : <p role="status" className="mt-3 text-sm">正在讀取卡片…</p>;
  }

  const { draft, categories, previews } = card;
  const category = categories.find((item) => item.id === draft.category_id);
  const preset = (category?.preset_key ?? null) as PresetCategory | null;
  const { fields, leftover } = editableFields(preset, draft.extracted_fields);
  const details = [...fields, ...leftover].flatMap((key) => {
    const value = draft.extracted_fields[key];
    return typeof value === "string" && value.trim() ? [[key, value] as const] : [];
  });

  return (
    <div className="mt-2 grid gap-4 md:grid-cols-2">
      <div className="grid min-w-0 content-start gap-3">
        <div>
          <p className="text-xs text-[var(--muted)]">{category?.name}{isUnverified(draft) && " · 未核對"}</p>
          <h4 className="text-lg font-semibold break-words">{draft.title}</h4>
        </div>
        <SmartActions card={{ id, fields: draft.extracted_fields, category: preset, imageIds: previews.map((image) => image.id) }} />
        {draft.summary && <p className="text-sm break-words whitespace-pre-wrap">{draft.summary}</p>}
        {details.length > 0 && <dl className="grid gap-2 text-sm">
          {details.map(([key, value]) => <div key={key}>
            <dt className="text-xs text-[var(--muted)]">{fieldLabels[key] ?? key}</dt>
            <dd className="break-words whitespace-pre-wrap">{value}</dd>
          </div>)}
        </dl>}
        {failure && <p role="alert" className="text-sm text-red-800">{failure}</p>}
        <div className="flex flex-wrap gap-2">
          <button type="button" className="button-secondary" onClick={() => setEditing(true)}>編輯</button>
          {isUnverified(draft) && <button type="button" className="button-secondary" disabled={busy} onClick={() => void markVerified()}>內容沒問題</button>}
        </div>
      </div>
      <div className="grid max-h-[75vh] content-start gap-3 overflow-auto" role="group" aria-label="可捲動的來源圖片" tabIndex={0}>
        {previews.length === 0 && <p className="text-sm text-stone-600">沒有可顯示的原圖。</p>}
        {previews.map(({ id: imageId, url }, index) => url
          ? <Image key={imageId} src={url} alt={`來源截圖 ${index + 1}`} width={520} height={520} unoptimized referrerPolicy="no-referrer"
            className="h-auto w-full rounded-lg border border-stone-200 object-contain" />
          : <p key={imageId} className="text-sm text-stone-600">無法預覽第 {index + 1} 張來源圖片。</p>)}
      </div>
    </div>
  );
}
