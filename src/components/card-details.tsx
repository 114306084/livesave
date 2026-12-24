import type { PresetCategory } from "@/contracts/analysis";
import { editableFields, type ReviewReason } from "@/contracts/organization";
import Image from "next/image";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { BrowserSupabase } from "./workspace";

export const fieldLabels: Record<string, string> = {
  course: "課程", topic: "主題", notes: "筆記", venue: "店家", dish: "餐點", address: "地址",
  price: "價格", url: "網址", destination: "目的地", place: "地點", dateText: "日期",
  property: "住宿名稱", checkInText: "入住日期", checkOutText: "退房日期",
  officialUrl: "網站原始網址", bookingUrl: "訂房原始網址", startDateTime: "活動開始（含時差）", endDateTime: "活動結束（含時差）",
  eventName: "活動名稱", organizer: "主辦方", deadlineText: "截止日期",
  extraInfo: "補充資訊", kind: "種類", product: "商品", brand: "品牌", seller: "賣家",
};

export type CardState = "draft" | "confirmed";
export type Category = { id: string; name: string; preset_key?: string | null };
type Draft = {
  id: string; title: string; category_id: string; extracted_fields: Record<string, unknown>; review_reasons: ReviewReason[];
  summary: string; origin_job_id: string | null; archive_method: string | null; human_reviewed_at: string | null;
};
type Preview = { id: string; url: string | null };
export type ReviewData = { draft: Draft; categories: Category[]; previews: Preview[]; original: unknown };

export async function loadReview(client: BrowserSupabase, id: string, state: CardState, signal: AbortSignal): Promise<ReviewData> {
  const [cardResult, categoryResult, linkResult] = await Promise.all([
    client.from("cards").select("id, title, summary, category_id, extracted_fields, origin_job_id, review_reasons, archive_method, human_reviewed_at")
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

const detailsId = "card-details";

export function scrollToDetails() {
  const details = document.getElementById(detailsId);
  // Beside the list, the card is already in view.
  if (details && getComputedStyle(details).position !== "sticky") details.scrollIntoView({ block: "start" });
}

export function returnToCard(elementId: string) {
  requestAnimationFrame(() => document.getElementById(elementId)?.scrollIntoView({ block: "center" }));
}

/** Holds the opened card outside its list, so it stays mounted while the list reloads. */
export function CardDetails({ label, closeLabel, onClose, children }: {
  label: string; closeLabel: string; onClose: () => void; children: ReactNode;
}) {
  const section = useRef<HTMLElement>(null);
  useEffect(() => { section.current?.focus({ preventScroll: true }); }, []);
  return (
    <section ref={section} id={detailsId} tabIndex={-1} aria-label={label} className="card-details">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm text-[var(--muted)]">{label}</h3>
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
          placeholder={key === "kind" ? "例如：咖啡廳、拉麵。留空會依內容判斷" : undefined}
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
    <div className="mt-3 grid gap-4 @2xl:grid-cols-2">
      <div>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">來源圖片</h3>
          <button className="button-secondary" onClick={() => setRefresh((current) => current + 1)}>重新載入圖片</button>
        </div>
        <div className="grid max-h-[45vh] content-start gap-3 overflow-auto rounded-lg @2xl:max-h-[75vh]" role="group" aria-label="可捲動的來源圖片" tabIndex={0}>
          {review.previews.length === 0 && <p className="text-sm text-[var(--muted)]">沒有可顯示的原圖。</p>}
          {review.previews.map(({ id: imageId, url }, index) => url ? (
            <Image
              className="h-auto w-full rounded-lg border border-[var(--line)] object-contain"
              key={imageId} src={url} alt={`來源截圖 ${index + 1}`}
              width={520} height={520} unoptimized referrerPolicy="no-referrer"
            />
          ) : <p key={imageId} className="text-sm text-[var(--muted)]">無法預覽第 {index + 1} 張來源圖片。</p>)}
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
        {shown.leftover.length > 0 && <fieldset className="grid gap-3 rounded-lg border border-[var(--line)] p-3">
          <legend className="px-1 text-sm">原類別留下的內容</legend>
          {shown.leftover.map(fieldInput)}
        </fieldset>}
        {failure && <p role="alert" className="text-sm text-red-800">{failure}</p>}
        <div className="action-bar">
          <button type="submit" value="save" className="button-secondary" disabled={saving}>{state === "draft" ? "儲存草稿" : "儲存卡片"}</button>
          {state === "draft" && <button type="submit" value="confirm" className="button-primary" disabled={saving}>確認並收藏</button>}
          {onDiscard && <button type="button" className="button-secondary" disabled={saving} onClick={onDiscard}>不收藏</button>}
        </div>
      </form>
    </div>
  );
}
