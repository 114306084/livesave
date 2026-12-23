import Image from "next/image";
import { useEffect, useState } from "react";
import { editableFields, isUnverified, reviewReasonLabels, fieldPreset } from "@/contracts/organization";
import { DraftEditor, fieldLabels, loadReview, scrollToDetails, type CardState, type ReviewData } from "./card-details";
import { SmartActions } from "./smart-actions";
import type { BrowserSupabase } from "./workspace";

/** Shows a card for reading. The form only appears when the person asks to edit. */
export function CardReader({ client, id, state = "confirmed", verifying = false, onChanged, onDiscard, onSkip }: {
  client: BrowserSupabase; id: string; state?: CardState; verifying?: boolean;
  onChanged: (message: string, confirmed: boolean) => void; onDiscard?: () => void; onSkip?: () => void;
}) {
  const [card, setCard] = useState<ReviewData | null>(null);
  const [editing, setEditing] = useState(false);
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const loaded = card !== null;

  useEffect(() => {
    const abort = new AbortController();
    loadReview(client, id, state, abort.signal).then((data) => {
      if (abort.signal.aborted) return;
      setCard(data);
      setFailure("");
    }).catch((error: unknown) => {
      if (!abort.signal.aborted) setFailure(error instanceof Error ? error.message : "無法載入這張卡片。");
    });
    return () => abort.abort();
  }, [client, id, state, refresh]);

  useEffect(() => { scrollToDetails(); }, [loaded, editing]);

  function changed(message: string, confirmed: boolean) {
    if (state === "confirmed" || !confirmed) setRefresh((current) => current + 1);
    onChanged(message, confirmed);
  }

  async function confirm() {
    setBusy(true);
    // The database records the time of any write by the owner to a saved card.
    const { data, error } = await client.from("cards").update({ state: "confirmed" })
      .eq("id", id).eq("state", state).select("id").maybeSingle();
    setBusy(false);
    if (error || !data) setFailure("無法更新這張卡片，請重新整理後再試。");
    else changed(state === "draft" ? "已確認並收藏草稿。" : "已標示為核對過。", true);
  }

  if (editing) {
    return <>
      <button type="button" className="button-secondary mt-3" onClick={() => setEditing(false)}>不改了，回到內容</button>
      <DraftEditor client={client} id={id} state={state} onDiscard={onDiscard} onSaved={(confirmed) => {
        setEditing(false);
        changed(confirmed ? "已確認並收藏草稿。" : state === "draft" ? "已儲存草稿。" : "已儲存卡片。", confirmed);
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
  const preset = fieldPreset(category?.preset_key, draft.extracted_fields);
  const { fields, leftover } = editableFields(preset, draft.extracted_fields);
  const details = [...fields, ...leftover].flatMap((key) => {
    const value = draft.extracted_fields[key];
    return typeof value === "string" && value.trim() ? [[key, value] as const] : [];
  });

  const doubts = draft.review_reasons.filter((reason) => reason !== "source_unverified").map((reason) => reviewReasonLabels[reason]);
  const warning = doubts.join("、") || (preset === "event" ? "活動請對照原圖確認日期" : "請對照原圖確認內容");

  return (<>
    <div className="mt-2 grid gap-4 @2xl:grid-cols-2">
      <div className="source-photos" role="group" aria-label="可捲動的來源圖片" tabIndex={0}>
        {previews.length === 0 && <p className="text-sm text-[var(--muted)]">沒有可顯示的原圖。</p>}
        {previews.map(({ id: imageId, url }, index) => url
          ? <a key={imageId} href={url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
            <Image src={url} alt={`來源截圖 ${index + 1}`} width={520} height={520} unoptimized referrerPolicy="no-referrer" className="h-auto w-full" /></a>
          : <p key={imageId} className="text-sm text-[var(--muted)]">無法預覽第 {index + 1} 張來源圖片。</p>)}
      </div>
      <div className="grid min-w-0 content-start gap-3">
        <div>
          <p className="text-sm text-[var(--muted)]">{category?.name}{isUnverified(draft) && " · 未核對"}</p>
          <h4 className="text-2xl font-black break-words">{draft.title}</h4>
        </div>
        {state === "draft" && <p className="rounded-2xl paper-summary px-4 py-2 text-sm">{warning}</p>}
        {state === "confirmed" && !verifying && <SmartActions card={{ id, fields: draft.extracted_fields, category: preset, imageIds: previews.map((image) => image.id) }} />}
        {draft.summary && <p className="break-words whitespace-pre-wrap">{draft.summary}</p>}
        {details.length > 0 && <dl className="text-sm">
          {details.map(([key, value]) => <div key={key} className="grid grid-cols-[5rem_minmax(0,1fr)] gap-2 border-t border-[var(--line)] py-2.5">
            <dt className="text-[var(--muted)]">{fieldLabels[key] ?? key}</dt>
            <dd className="font-medium break-words whitespace-pre-wrap">{value}</dd>
          </div>)}
        </dl>}
      </div>
    </div>
    {failure && <p role="alert" className="mt-3 text-sm text-red-800">{failure}</p>}
    <div className="action-bar mt-3">
      {state === "draft" && <button type="button" className="button-primary" disabled={busy} onClick={() => void confirm()}>確認並收藏</button>}
      {state === "confirmed" && isUnverified(draft) && <button type="button" className={verifying ? "button-primary" : "button-secondary"} disabled={busy} onClick={() => void confirm()}>內容沒問題</button>}
      <button type="button" className="button-secondary" disabled={busy} onClick={() => setEditing(true)}>編輯</button>
      {onSkip && <button type="button" className="button-secondary" disabled={busy} onClick={onSkip}>跳過</button>}
      {onDiscard && <button type="button" className="button-secondary" disabled={busy} onClick={onDiscard}>不收藏</button>}
    </div>
  </>);
}
