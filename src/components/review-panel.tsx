import { cardHighlights, reviewReasonLabels, type ReviewReason, fieldPreset } from "@/contracts/organization";
import { CardDetails, fieldLabels, returnToCard, type Category } from "./card-details";
import { CardReader } from "./card-reader";
import { ScreenshotThumbnail } from "./screenshot-thumbnail";
import { useEffect, useState } from "react";
import type { BrowserSupabase } from "./workspace";

type DraftSummary = {
  id: string; title: string; review_reasons: ReviewReason[];
  category_id: string; extracted_fields: Record<string, unknown>;
  card_images: { image_id: string; user_id: string }[];
};
const reviewPageSize = 50;

function hasReviewRisk(draft: DraftSummary, sourceUnavailable: boolean) {
  return sourceUnavailable || !draft.card_images.length || draft.review_reasons.some((reason) => reason !== "source_unverified");
}

function reviewFields(draft: DraftSummary, category?: Category) {
  const preferred = cardHighlights[fieldPreset(category?.preset_key, draft.extracted_fields) ?? "other"];
  return [...new Set([...preferred, ...Object.keys(draft.extracted_fields)])].flatMap((key) => {
    const value = draft.extracted_fields[key];
    return typeof value === "string" && value.trim() ? [[key, value] as const] : [];
  }).slice(0, 3);
}

export function ReviewPanel({
  client, draftId, onReview, onConfirm, revision,
}: {
  client: BrowserSupabase;
  draftId: string | null;
  onReview: (id: string | null) => void;
  onConfirm: () => void;
  revision: number;
}) {
  const [drafts, setDrafts] = useState<DraftSummary[] | null>(null);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [page, setPage] = useState(0);
  const [hasNextPage, setHasNextPage] = useState(false);
  const [sourcesLoading, setSourcesLoading] = useState(true);
  const [unreadableSources, setUnreadableSources] = useState<string[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [bulkCategory, setBulkCategory] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [confirming, setConfirming] = useState(false);

  const [filter, setFilter] = useState("");
  const [preview, setPreview] = useState<DraftSummary[] | null>(null);
  const [acknowledged, setAcknowledged] = useState<string[]>([]);
  const visibleDrafts = drafts ?? [];
  const selectedDrafts = (drafts ?? []).filter(({ id }) => selected.includes(id));

  function sourceUnavailable(item: DraftSummary) {
    const source = item.card_images[0]?.image_id;
    return Boolean(source && (!thumbs[source] || unreadableSources.includes(source)));
  }

  function needsAcknowledgement(item: DraftSummary) {
    return hasReviewRisk(item, sourceUnavailable(item));
  }

  function showPage(nextPage: number) {
    setPreview(null);
    setSelected([]);
    setDrafts(null);
    setPage(nextPage);
  }

  function reloadDrafts() {
    setPreview(null);
    setDrafts(null);
    setRefresh((current) => current + 1);
  }

  function openPreview(items: DraftSummary[]) {
    setAcknowledged([]);
    setError("");
    setPreview(items);
    requestAnimationFrame(() => document.getElementById("confirm-preview")?.scrollIntoView({ block: "nearest" }));
  }

  async function confirmPreview() {
    if (!preview || confirming || sourcesLoading || preview.some((item) => needsAcknowledgement(item) && !acknowledged.includes(item.id))) return;
    setConfirming(true);
    setError("");
    try {
      const { data, error } = await client.rpc("confirm_review_selection", {
        selection: preview.map((item) => ({
          id: item.id, title: item.title, category: item.category_id, fields: item.extracted_fields,
          reasons: item.review_reasons, ack: acknowledged.includes(item.id),
        })),
      });
      if (error || data !== preview.length) throw error ?? new Error();
      setNotice(`已確認 ${data} 張草稿。可從收藏庫繼續修改。`);
      setPreview(null);
      setSelected([]);
      setBulkCategory("");
      onReview(null);
      onConfirm();
      setRefresh((current) => current + 1);
    } catch {
      setNotice("這次確認未完成。已重新載入草稿，請重新核對預覽。");
      reloadDrafts();
    } finally {
      setConfirming(false);
    }
  }

  /** Drops handled drafts from the page and opens the one after the draft being read. */
  function moveOn(ids: string[]) {
    const position = visibleDrafts.findIndex(({ id }) => id === draftId);
    const next = position < 0 ? undefined : visibleDrafts.slice(position + 1).find(({ id }) => !ids.includes(id));
    setDrafts((previous) => previous?.filter(({ id }) => !ids.includes(id)) ?? null);
    setSelected((previous) => previous.filter((id) => !ids.includes(id)));
    setPreview(null);
    if (draftId && ids.includes(draftId)) onReview(next?.id ?? null);
    onConfirm();
    setRefresh((current) => current + 1);
  }

  async function discard(ids: string[]) {
    if (!ids.length || confirming || !window.confirm(
      `不收藏這 ${ids.length} 張？整理結果會刪除，無法復原。原始截圖會保留，但再次匯入同一張不會重新整理。`,
    )) return;
    setConfirming(true);
    setNotice("");
    setError("");
    try {
      const { data, error } = await client.from("cards").delete().in("id", ids).eq("state", "draft")
        .is("merged_into_id", null).eq("merged_archive", false).select("id");
      if (error) throw error;
      if (data.length) setNotice(`已略過 ${data.length} 張，不會加入收藏庫。`);
      if (data.length < ids.length) setError(`有 ${ids.length - data.length} 張未略過。請重新整理，合併中的草稿要先拆分。`);
      moveOn(data.map(({ id }) => id));
    } catch {
      setError("無法略過所選項目，請重新整理後再試。");
    } finally {
      setConfirming(false);
    }
  }

  async function changeCategory(ids: string[], category: string) {
    if (!ids.length || !category || confirming) return;
    setConfirming(true);
    setPreview(null);
    setError("");
    try {
      const { data, error } = await client.from("cards").update({ category_id: category })
        .in("id", ids).eq("state", "draft").is("merged_into_id", null).eq("merged_archive", false).select("id");
      if (error || !data.length) throw error ?? new Error();
      const changed = new Set(data.map(({ id }) => id));
      setDrafts((previous) => previous?.map((item) => changed.has(item.id) ? { ...item, category_id: category } : item) ?? null);
      setNotice(`已重新分類 ${data.length} 張草稿。`);
      setBulkCategory("");
      onReview(null);
      onConfirm();
      setRefresh((current) => current + 1);
    } catch {
      setError("無法更新所選項目，請重新整理後再試。");
    } finally {
      setConfirming(false);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    async function loadDrafts() {
      try {
        setSourcesLoading(true);
        const from = page * reviewPageSize;
        const query = client.from("cards").select("id,title,category_id,extracted_fields,review_reasons,card_images(image_id,user_id)")
          .eq("state", "draft").is("merged_into_id", null).eq("merged_archive", false)
          .order("created_at", { ascending: false }).order("id", { ascending: false })
          .range(from, from + reviewPageSize);
        if (filter) query.eq("category_id", filter);
        const [{ data, error }, groups] = await Promise.all([
          query.abortSignal(controller.signal).overrideTypes<DraftSummary[], { merge: false }>(),
          client.from("categories").select("id,name,preset_key").order("name").abortSignal(controller.signal),
        ]);
        if (controller.signal.aborted) return;
        if (error || groups.error) throw error ?? groups.error;
        if (!data.length && page > 0) {
          setPage(page - 1);
          return;
        }
        const rows = data.slice(0, reviewPageSize);
        setHasNextPage(data.length > reviewPageSize);
        setDrafts(rows);
        setCategories(groups.data);
        const paths = [...new Set(rows.flatMap(({ card_images }) => {
          const first = card_images[0];
          return first ? [`${first.user_id}/${first.image_id}`] : [];
        }))];
        const signed = paths.length ? await client.storage.from("screenshots").createSignedUrls(paths, 300) : null;
        if (controller.signal.aborted) return;
        setThumbs(Object.fromEntries(signed?.data?.flatMap(({ path, signedUrl, error }) =>
          path && signedUrl && !error ? [[path.split("/").at(-1)!, signedUrl]] : []) ?? []));
        setUnreadableSources([]);
        setError("");
      } catch {
        if (!controller.signal.aborted) setError("無法取得要確認的卡片，請重新整理。");
      } finally {
        if (!controller.signal.aborted) setSourcesLoading(false);
      }
    }
    void loadDrafts();
    return () => controller.abort();
  }, [client, filter, page, refresh, revision]);

  return (
    <section aria-labelledby="review-heading" className="panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="review-heading" tabIndex={-1} className="text-2xl font-black">等你確認</h2>
        <div className="flex flex-wrap gap-2">
          <button className="button-secondary" onClick={reloadDrafts} disabled={confirming}>重新整理</button>
        </div>
      </div>
      {error && <p role="alert" className="mt-3 text-sm text-red-800">{error}</p>}
      {notice && <p role="status" className="mt-3 text-sm paper-feedback">{notice}</p>}
      {draftId && (
        <CardDetails key={draftId} label="核對草稿" closeLabel="稍後處理" onClose={() => {
          onReview(null);
          returnToCard(`draft-${draftId}`);
        }}>
          <CardReader
            client={client}
            id={draftId}
            state="draft"
            onDiscard={() => void discard([draftId])}
            onChanged={(message, confirmed) => {
              setNotice(message);
              if (confirmed) moveOn([draftId]);
              else setRefresh((current) => current + 1);
            }}
          />
        </CardDetails>
      )}
      {!drafts && !error && <p role="status" className="mt-3 text-sm text-[var(--muted)]">正在讀取草稿…</p>}
      {drafts?.length === 0 && <p className="mt-3 text-sm text-[var(--muted)]">{filter ? "這個類別沒有要確認的。" : "都確認完了。"}</p>}
      {drafts && (drafts.length > 0 || filter || page > 0) && (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <label className="grid gap-1 text-sm">待確認類別
            <select className="input" value={filter} disabled={confirming} onChange={(event) => { setFilter(event.target.value); showPage(0); }}>
              <option value="">全部類別</option>
              {categories.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          <button className="button-secondary" disabled={!visibleDrafts.length || confirming}
            onClick={() => setSelected(visibleDrafts.map(({ id }) => id))}>選取本頁</button>
          {(page > 0 || hasNextPage) && <div className="flex items-center gap-2">
            <button className="button-secondary" disabled={page === 0 || confirming} onClick={() => showPage(page - 1)}>上一頁</button>
            <span className="text-sm">第 {page + 1} 頁</span>
            <button className="button-secondary" disabled={!hasNextPage || confirming} onClick={() => showPage(page + 1)}>下一頁</button>
          </div>}
        </div>
      )}
      {selectedDrafts.length > 0 && (
        <div className="sticky top-2 z-20 mt-3 flex flex-wrap items-end gap-2 rounded-xl paper-summary p-3">
          <label className="grid gap-1 text-sm">待處理項目的新類別
            <select className="input" value={bulkCategory} onChange={(event) => setBulkCategory(event.target.value)}>
              <option value="">沿用原類別</option>
              {categories.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          <button className="button-secondary" disabled={!bulkCategory || confirming} onClick={() => void changeCategory(selectedDrafts.map(({ id }) => id), bulkCategory)}>批次改類別</button>
          <button className="button-primary" disabled={confirming || sourcesLoading} onClick={() => openPreview(selectedDrafts)}>
            預覽確認（{selectedDrafts.length}）
          </button>
          <button className="button-secondary" disabled={confirming} onClick={() => void discard(selectedDrafts.map(({ id }) => id))}>不收藏所選</button>
          <button className="button-secondary" onClick={() => setSelected([])}>取消選取</button>
        </div>
      )}
      {visibleDrafts.length > 0 && (
        <ul className="mt-3 grid gap-2 xl:grid-cols-2">
          {visibleDrafts.map((draft) => {
            const image = thumbs[draft.card_images[0]?.image_id];
            const group = categories.find(({ id }) => id === draft.category_id);
            const fields = reviewFields(draft, group);
            return (
            <li key={draft.id} id={`draft-${draft.id}`} className="library-card grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-2 p-3">
              <label className="grid size-11 cursor-pointer place-items-center self-start rounded-lg hover:bg-[var(--soft)]">
              <input
                className="size-5" type="checkbox" aria-label={`選取草稿 ${draft.title}`}
                checked={selected.includes(draft.id)}
                onChange={(event) => setSelected((ids) => event.target.checked ? [...ids, draft.id] : ids.filter((id) => id !== draft.id))}
              />
              </label>
              <div className="flex min-w-0 items-start gap-2">
              {image && <a href={image} target="_blank" rel="noopener noreferrer" aria-label={`查看原圖 ${draft.title}`}>
                <ScreenshotThumbnail url={image} title={draft.title} hasSource compact
                  onUnavailable={() => setUnreadableSources((ids) => {
                    const id = draft.card_images[0].image_id;
                    return ids.includes(id) ? ids : [...ids, id];
                  })} />
              </a>}
              <button
                className="min-w-0 flex-1 break-all rounded-xl px-2 py-2 text-left text-sm paper-row"
                aria-pressed={draft.id === draftId}
                onClick={() => { setNotice(""); onReview(draft.id); }}
              >
                <span className="block font-medium">{draft.title}</span>
                <span className="line-clamp-3 text-xs">{group?.name}
                  {fields.map(([key, value]) => ` · ${fieldLabels[key] ?? key}：${String(value)}`)}
                </span>
                {!draft.card_images.length && <span className="block text-xs text-amber-900">缺少來源圖</span>}
                {!sourcesLoading && sourceUnavailable(draft) && <span className="block text-xs text-amber-900">來源圖暫時無法開啟</span>}
                <span className="block text-xs text-amber-900">
                  {(draft.review_reasons ?? []).filter((reason) => reason !== "source_unverified").map((reason) => reviewReasonLabels[reason]).join(" · ")}
                </span>
              </button>
              </div>
            </li>
          ); })}
        </ul>
      )}
      {preview && <section aria-labelledby="confirm-preview" className="panel mt-4 border-amber-300" ref={(element) => {
        if (element && !element.contains(document.activeElement)) element.focus({ preventScroll: true });
      }} tabIndex={-1}>
        <h3 id="confirm-preview" className="font-semibold">確認前預覽 · {preview.length} 張</h3>
        <p className="mt-1 text-sm">請檢查分類與重點欄位。有警示的項目須逐張勾選核對。</p>
        <ul className="my-3 grid max-h-80 gap-2 overflow-auto">
          {preview.map((item) => {
            const group = categories.find(({ id }) => id === item.category_id);
            const image = thumbs[item.card_images[0]?.image_id];
            return <li key={item.id} className="rounded-lg border p-2 text-sm">
              {image && !sourceUnavailable(item) && <a href={image} target="_blank" rel="noopener noreferrer"
                className="float-right ml-2 rounded px-2 py-1 text-amber-900 underline" aria-label={`預覽查看原圖 ${item.title}`}>原圖</a>}
              <strong>{item.title}</strong> · {group?.name}
              {reviewFields(item, group).map(([key, value]) => <p key={key} className="line-clamp-4 break-words">{fieldLabels[key] ?? key} · {value}</p>)}
              {item.review_reasons.map((reason) => <p key={reason} className="text-amber-900">{reviewReasonLabels[reason]}</p>)}
              {needsAcknowledgement(item) && <label className="flex min-h-11 items-center gap-2 text-amber-900">
                <input type="checkbox" checked={acknowledged.includes(item.id)} disabled={confirming}
                  onChange={(event) => setAcknowledged((ids) => event.target.checked ? [...ids, item.id] : ids.filter((id) => id !== item.id))} />
                {!item.card_images.length ? "這張沒有來源圖，我仍要收藏" : sourceUnavailable(item) ? "這張來源圖無法開啟，我仍要收藏" : "已核對這張的警示"} · {item.title}
              </label>}
            </li>;
          })}
        </ul>
        <div className="flex flex-wrap gap-2">
          <button className="button-primary" disabled={confirming || sourcesLoading || preview.some((item) => needsAcknowledgement(item) && !acknowledged.includes(item.id))} onClick={() => void confirmPreview()}>確認收藏這些卡片</button>
          <button className="button-secondary" disabled={confirming} onClick={() => setPreview(null)}>返回檢查</button>
        </div>
      </section>}
    </section>
  );
}

