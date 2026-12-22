import { cardHighlights, editableFields, reviewReasonLabels, type ReviewReason } from "@/contracts/organization";
import type { PresetCategory } from "@/contracts/analysis";
import Image from "next/image";
import { ScreenshotThumbnail } from "./screenshot-thumbnail";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { BrowserSupabase } from "./workspace";

export const fieldLabels: Record<string, string> = {
  course: "課程", topic: "主題", notes: "筆記", venue: "店家", dish: "餐點", address: "地址",
  price: "價格", url: "網址", destination: "目的地", place: "地點", dateText: "日期",
  property: "住宿名稱", checkInText: "入住日期", checkOutText: "退房日期",
  officialUrl: "網站原始網址", bookingUrl: "訂房原始網址", startDateTime: "活動開始（含時差）", endDateTime: "活動結束（含時差）",
  eventName: "活動名稱", organizer: "主辦方", deadlineText: "截止日期",
  product: "商品", brand: "品牌", seller: "賣家",
};

type CardState = "draft" | "confirmed";
type DraftSummary = {
  id: string; title: string; review_reasons: ReviewReason[];
  category_id: string; extracted_fields: Record<string, unknown>;
  card_images: { image_id: string; user_id: string }[];
};
type Category = { id: string; name: string; preset_key?: string | null };
type Draft = DraftSummary & {
  summary: string; origin_job_id: string | null; archive_method: string | null; human_reviewed_at: string | null;
};
type Preview = { id: string; url: string | null };
export type ReviewData = { draft: Draft; categories: Category[]; previews: Preview[]; original: unknown };

export async function loadReview(client: BrowserSupabase, id: string, state: CardState, signal: AbortSignal): Promise<ReviewData> {
  const [cardResult, categoryResult, linkResult] = await Promise.all([
    client.from("cards").select("id, title, summary, category_id, extracted_fields, origin_job_id, archive_method, human_reviewed_at")
      .eq("id", id).eq("state", state).is("merged_into_id", null).eq("merged_archive", false).abortSignal(signal).maybeSingle().overrideTypes<Draft, { merge: false }>(),
    client.from("categories").select("id, name, preset_key").order("name").abortSignal(signal).overrideTypes<Category[], { merge: false }>(),
    client.from("card_images").select("image_id").eq("card_id", id).abortSignal(signal).overrideTypes<{ image_id: string }[], { merge: false }>(),
  ]);
  if (cardResult.error || categoryResult.error || linkResult.error) throw new Error("無法載入草稿。");
  if (!cardResult.data) throw new Error("找不到這張卡片。");
  const ids = linkResult.data.map(({ image_id }) => image_id);
  const previews: Preview[] = [];
  if (ids.length) {
    const { data: images, error } = await client.from("images").select("id, object_path")
      .in("id", ids).order("created_at").abortSignal(signal)
      .overrideTypes<{ id: string; object_path: string }[], { merge: false }>();
    if (error) throw new Error("無法載入來源圖片。");
    const paths = images.map(({ object_path }) => object_path);
    if (paths.length) {
      const { data } = await client.storage.from("screenshots").createSignedUrls(paths, 300);
      const urls = new Map(data?.map(({ path, signedUrl }) => [path, signedUrl]));
      for (const image of images) previews.push({ id: image.id, url: urls.get(image.object_path) ?? null });
    }
  }
  const original = cardResult.data.origin_job_id
    ? await client.from("analysis_jobs").select("result").eq("id", cardResult.data.origin_job_id).abortSignal(signal).maybeSingle()
    : null;
  return { draft: cardResult.data, categories: categoryResult.data, previews, original: original?.data?.result };
}

const reviewPageSize = 50;

function hasReviewRisk(draft: DraftSummary, sourceUnavailable: boolean) {
  return sourceUnavailable || !draft.card_images.length || draft.review_reasons.some((reason) => reason !== "source_unverified");
}

function reviewFields(draft: DraftSummary, category?: Category) {
  const preferred = cardHighlights[category?.preset_key as PresetCategory] ?? [];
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
        if (!controller.signal.aborted) setError("無法取得待審草稿，請重新整理。");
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
        <h2 id="review-heading" tabIndex={-1} className="text-xl font-semibold">待審草稿</h2>
        <div className="flex flex-wrap gap-2">
          <button className="button-secondary" onClick={reloadDrafts} disabled={confirming}>重新整理草稿</button>
        </div>
      </div>
      {error && <p role="alert" className="mt-3 text-sm text-red-800">{error}</p>}
      {notice && <p role="status" className="mt-3 text-sm paper-feedback">{notice}</p>}
      {draftId && (
        <CardDetails key={draftId} label="核對草稿" closeLabel="稍後處理" onClose={() => {
          onReview(null);
          returnToCard(`draft-${draftId}`);
        }}>
          <DraftEditor
            client={client}
            id={draftId}
            onDiscard={() => void discard([draftId])}
            onSaved={(confirmed) => {
              setNotice(confirmed ? "已確認並收藏草稿。" : "已儲存草稿。");
              if (confirmed) moveOn([draftId]);
              else setRefresh((current) => current + 1);
            }}
          />
        </CardDetails>
      )}
      {!drafts && !error && <p role="status" className="mt-3 text-sm text-stone-600">正在讀取草稿…</p>}
      {drafts?.length === 0 && <p className="mt-3 text-sm text-stone-600">{filter ? "此類別沒有待審草稿。" : "目前沒有待審草稿。"}</p>}
      {drafts && (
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
              <label className="grid size-11 cursor-pointer place-items-center self-start rounded-lg hover:bg-orange-50">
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
                <span className="block text-xs text-stone-600">
                  {(draft.review_reasons ?? []).map((reason) => reviewReasonLabels[reason]).join(" · ") || "等待人工確認"}
                </span>
              </button>
              </div>
              <div className="col-start-2 flex min-w-0 flex-wrap items-end gap-2">
                <label className="grid min-w-0 gap-1 text-xs">快速改類別
                  <select className="input max-w-full" value={draft.category_id} disabled={confirming} onChange={(event) => void changeCategory([draft.id], event.target.value)}>
                    {categories.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
                  </select>
                </label>
                <button className="button-secondary" disabled={confirming || sourcesLoading} onClick={() => openPreview([draft])}>{needsAcknowledgement(draft) ? "核對後確認" : "快速確認"}</button>
                <button className="button-secondary" disabled={confirming} aria-label={`不收藏 ${draft.title}`} onClick={() => void discard([draft.id])}>不收藏</button>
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

const detailsId = "card-details";

export function scrollToDetails() {
  document.getElementById(detailsId)?.scrollIntoView({ block: "start" });
}

export function returnToCard(elementId: string) {
  requestAnimationFrame(() => document.getElementById(elementId)?.scrollIntoView({ block: "center" }));
}

/** Holds the opened card above its list, so it stays mounted while the list reloads. */
export function CardDetails({ label, closeLabel, onClose, children }: {
  label: string; closeLabel: string; onClose: () => void; children: ReactNode;
}) {
  const section = useRef<HTMLElement>(null);
  useEffect(() => { section.current?.focus({ preventScroll: true }); }, []);
  return (
    <section ref={section} id={detailsId} tabIndex={-1} aria-label={label} className="mt-3 scroll-mt-2 rounded-xl border border-stone-200 p-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold">{label}</h3>
        <button type="button" className="button-secondary" onClick={onClose}>{closeLabel}</button>
      </div>
      {children}
    </section>
  );
}

export function DraftEditor({
  client, id, onSaved, onDiscard, state = "draft",
}: {
  client: BrowserSupabase;
  id: string;
  onSaved: (confirmed: boolean) => void;
  onDiscard?: () => void;
  state?: CardState;
}) {
  const [review, setReview] = useState<ReviewData | null>(null);
  const [category, setCategory] = useState("");
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [failure, setFailure] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const loaded = review !== null;
  const initialized = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    async function read() {
      try {
        const data = await loadReview(client, id, state, controller.signal);
        if (controller.signal.aborted) return;
        // Reloading the images must keep edits in progress.
        if (!initialized.current) {
          initialized.current = true;
          setCategory(data.draft.category_id);
          setValues(data.draft.extracted_fields);
        }
        setReview((current) => current ? { ...current, previews: data.previews } : data);
        setFailure("");
      } catch (error) {
        if (!controller.signal.aborted) setFailure(error instanceof Error ? error.message : "無法載入草稿。");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void read();
    return () => controller.abort();
  }, [client, id, refresh, state]);

  // The editor is short until its card arrives, so bring it into view again once it has its full height.
  useEffect(() => {
    scrollToDetails();
  }, [loaded]);

  const preset = review?.categories.find((item) => item.id === category)?.preset_key as PresetCategory | null | undefined;
  const shown = editableFields(preset, review?.draft.extracted_fields ?? {}, values);

  function fieldInput(key: string) {
    const value = values[key];
    return (
      <label className="grid gap-1 text-sm font-medium" key={key}>
        {fieldLabels[key] ?? key}
        <textarea className="input" name={`field:${key}`} rows={typeof value === "string" && (value.length > 60 || value.includes("\n")) ? 8 : 1} value={typeof value === "string" ? value : ""}
          onChange={(event) => setValues((previous) => ({ ...previous, [key]: event.target.value }))} />
      </label>
    );
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!review) return;
    const confirmed = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "confirm";
    const form = new FormData(event.currentTarget);
    const title = String(form.get("title")).trim();
    if (!title) {
      setFailure("請輸入卡片標題。");
      return;
    }

    const fields = { ...review.draft.extracted_fields, ...values };
    for (const key of shown.fields) fields[key] ??= null;
    for (const [key, value] of Object.entries(fields)) {
      if (typeof value === "string" && !value.trim()) fields[key] = null;
    }
    setSaving(true);
    setFailure("");
    try {
      const { data, error } = await client.from("cards").update({
        title, summary: String(form.get("summary")), category_id: category,
        extracted_fields: fields, ...(confirmed ? { state: "confirmed" } : {}),
      }).eq("id", id).eq("state", state).select("id").maybeSingle();
      if (error || !data) throw error ?? new Error("No matching draft");
      onSaved(confirmed);
    } catch {
      setFailure("無法儲存這張卡片，請重新整理後再試。");
    } finally {
      setSaving(false);
    }
  }

  if (!review) {
    return (
      <div className="mt-4 text-sm">
        {loading && <p role="status">正在讀取草稿…</p>}
        {failure && (
          <div className="flex flex-wrap items-center gap-2">
            <p role="alert" className="text-red-800">{failure}</p>
            <button className="button-secondary" onClick={() => { setLoading(true); setRefresh((current) => current + 1); }}>
              重試
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="mt-3 grid gap-4 md:grid-cols-2">
      <div>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">來源圖片</h3>
          <button className="button-secondary" onClick={() => setRefresh((current) => current + 1)}>重新載入圖片</button>
        </div>
        <div className="grid max-h-[45vh] content-start gap-3 overflow-auto rounded-lg md:max-h-[75vh]" role="group" aria-label="可捲動的來源圖片" tabIndex={0}>
          {review.previews.length === 0 && <p className="text-sm text-stone-600">沒有可顯示的原圖。</p>}
          {review.previews.map(({ id: imageId, url }, index) => url ? (
            <Image
              className="h-auto w-full rounded-lg border border-stone-200 object-contain"
              key={imageId} src={url} alt={`來源截圖 ${index + 1}`}
              width={520} height={520} unoptimized referrerPolicy="no-referrer"
            />
          ) : <p key={imageId} className="text-sm text-stone-600">無法預覽第 {index + 1} 張來源圖片。</p>)}
        </div>
        {review.original != null && <details className="mt-2 text-sm">
          <summary className="cursor-pointer">原始 AI 擷取</summary>
          <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all">{JSON.stringify(review.original, null, 2)}</pre>
        </details>}
      </div>
      <form className="grid content-start gap-3" onSubmit={save}>
        <label className="grid gap-1 text-sm font-medium">
          卡片標題
          <input className="input" name="title" defaultValue={review.draft.title} required maxLength={200} />
        </label>
        <label className="grid gap-1 text-sm font-medium">
          主類別
          <select className="input" name="category" required value={category} onChange={(event) => setCategory(event.target.value)}>
            {review.categories.map(({ id, name }) => <option value={id} key={id}>{name}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-sm font-medium">
          摘要
          <textarea className="input" name="summary" rows={3} defaultValue={review.draft.summary} />
        </label>
        {shown.fields.map(fieldInput)}
        {shown.leftover.length > 0 && <fieldset className="grid gap-3 rounded-lg border border-stone-200 p-3">
          <legend className="px-1 text-sm">原類別留下的內容</legend>
          {shown.leftover.map(fieldInput)}
        </fieldset>}
        {failure && <p role="alert" className="text-sm text-red-800">{failure}</p>}
        <div className="flex flex-wrap gap-2">
          <button type="submit" value="save" className="button-secondary" disabled={saving}>{state === "draft" ? "儲存草稿" : "儲存卡片"}</button>
          {state === "draft" && <button type="submit" value="confirm" className="button-primary" disabled={saving}>確認並收藏</button>}
          {onDiscard && <button type="button" className="button-secondary" disabled={saving} onClick={onDiscard}>不收藏</button>}
        </div>
      </form>
    </div>
  );
}
