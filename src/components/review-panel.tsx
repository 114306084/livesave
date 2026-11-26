import { reviewReasonLabels, type ReviewReason } from "@/contracts/organization";
import Image from "next/image";
import { ScreenshotThumbnail } from "./screenshot-thumbnail";
import { useEffect, useState, type FormEvent } from "react";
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
type Category = { id: string; name: string };
type Draft = DraftSummary & { category_id: string; summary: string; origin_job_id: string | null };
type Preview = { id: string; url: string | null };
type ReviewData = { draft: Draft; categories: Category[]; previews: Preview[]; original: unknown };

async function loadReview(client: BrowserSupabase, id: string, state: CardState, signal: AbortSignal): Promise<ReviewData> {
  const [cardResult, categoryResult, linkResult] = await Promise.all([
    client.from("cards").select("id, title, summary, category_id, extracted_fields, origin_job_id")
      .eq("id", id).eq("state", state).is("merged_into_id", null).eq("merged_archive", false).abortSignal(signal).maybeSingle().overrideTypes<Draft, { merge: false }>(),
    client.from("categories").select("id, name").order("name").abortSignal(signal).overrideTypes<Category[], { merge: false }>(),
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
  const [categories, setCategories] = useState<Category[]>([]);
  const [bulkCategory, setBulkCategory] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [confirming, setConfirming] = useState(false);

  async function updateSelected(confirm: boolean) {
    setConfirming(true);
    setError("");
    try {
      const result = await client.from("cards").update({
        ...(confirm && { state: "confirmed" }), ...(bulkCategory && { category_id: bulkCategory }),
      })
        .in("id", selected).eq("state", "draft").is("merged_into_id", null).eq("merged_archive", false).select("id");
      if (result.error || !result.data.length) throw result.error ?? new Error();
      setNotice(confirm ? `已確認 ${result.data.length} 張草稿。` : `已重新分類 ${result.data.length} 張草稿。`);
      setSelected([]);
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
        const [{ data, error }, groups] = await Promise.all([
          client.from("cards").select("id,title,category_id,extracted_fields,review_reasons,card_images(image_id,user_id)").eq("state", "draft").is("merged_into_id", null).eq("merged_archive", false)
            .order("created_at", { ascending: false }).limit(100).abortSignal(controller.signal)
            .overrideTypes<DraftSummary[], { merge: false }>(),
          client.from("categories").select("id,name").order("name").abortSignal(controller.signal),
        ]);
        if (controller.signal.aborted) return;
        if (error || groups.error) throw error ?? groups.error;
        setDrafts(data);
        setCategories(groups.data);
        const paths = [...new Set(data.flatMap(({ card_images }) => {
          const first = card_images[0];
          return first ? [`${first.user_id}/${first.image_id}`] : [];
        }))];
        if (paths.length) {
          const signed = await client.storage.from("screenshots").createSignedUrls(paths, 300);
          if (!controller.signal.aborted) setThumbs(Object.fromEntries(signed.data?.flatMap(({ path, signedUrl }) =>
            path && signedUrl ? [[path.split("/").at(-1)!, signedUrl]] : []) ?? []));
        }
        setError("");
      } catch {
        if (!controller.signal.aborted) setError("無法取得待審草稿，請重新整理。");
      }
    }
    void loadDrafts();
    return () => controller.abort();
  }, [client, refresh, revision]);

  return (
    <section aria-labelledby="review-heading" className="panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="review-heading" tabIndex={-1} className="text-xl font-semibold">待審草稿</h2>
        <div className="flex gap-2">
          <button className="button-secondary" onClick={() => setRefresh((current) => current + 1)}>重新整理草稿</button>
          <button className="button-primary" disabled={!selected.length || confirming} onClick={() => void updateSelected(true)}>
            確認所選草稿{selected.length ? `（${selected.length}）` : ""}
          </button>
        </div>
      </div>
      {error && <p role="alert" className="mt-3 text-sm text-red-800">{error}</p>}
      {notice && <p role="status" className="mt-3 text-sm text-teal-800">{notice}</p>}
      {!drafts && !error && <p role="status" className="mt-3 text-sm text-stone-600">正在讀取草稿…</p>}
      {drafts?.length === 0 && <p className="mt-3 text-sm text-stone-600">目前沒有待審草稿。</p>}
      {selected.length > 0 && (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <label className="grid gap-1 text-sm">待處理項目的新類別
            <select className="input" value={bulkCategory} onChange={(event) => setBulkCategory(event.target.value)}>
              <option value="">沿用原類別</option>
              {categories.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          <button className="button-secondary" disabled={!bulkCategory || confirming} onClick={() => void updateSelected(false)}>批次改類別</button>
        </div>
      )}
      {drafts && drafts.length > 0 && (
        <ul className="mt-3 max-h-96 space-y-2 overflow-auto">
          {drafts.map((draft) => {
            const image = thumbs[draft.card_images[0]?.image_id];
            const fields = Object.entries(draft.extracted_fields).filter(([, value]) => typeof value === "string" && value).slice(0, 2);
            return (
            <li key={draft.id} className="library-card flex items-center gap-2 p-2 sm:p-3">
              <input
                type="checkbox" aria-label={`選取草稿 ${draft.title}`}
                checked={selected.includes(draft.id)}
                onChange={(event) => setSelected((ids) => event.target.checked ? [...ids, draft.id] : ids.filter((id) => id !== draft.id))}
              />
              {image && <a href={image} target="_blank" rel="noopener noreferrer" aria-label={`查看原圖 ${draft.title}`}>
                <ScreenshotThumbnail url={image} title={draft.title} hasSource compact />
              </a>}
              <button
                className="min-w-0 flex-1 break-words rounded-xl px-2 py-2 text-left text-sm hover:bg-violet-50 aria-pressed:bg-violet-50"
                aria-pressed={draft.id === draftId}
                onClick={() => { setNotice(""); onReview(draft.id); }}
              >
                <span className="block font-medium">{draft.title}</span>
                <span className="block text-xs">{categories.find(({ id }) => id === draft.category_id)?.name}
                  {fields.map(([key, value]) => ` · ${fieldLabels[key] ?? key}：${String(value)}`)}
                </span>
                <span className="block text-xs text-stone-600">
                  {(draft.review_reasons ?? []).map((reason) => reviewReasonLabels[reason]).join(" · ") || "等待人工確認"}
                </span>
              </button>
            </li>
          ); })}
        </ul>
      )}
      {draftId && <button type="button" className="button-secondary mt-3" onClick={() => onReview(null)}>稍後處理</button>}
      {draftId && (
        <DraftEditor
          key={draftId}
          client={client}
          id={draftId}
          onSaved={(confirmed) => {
            setRefresh((current) => current + 1);
            setNotice(confirmed ? "已確認並收藏草稿。" : "已儲存草稿。");
            if (confirmed) { onReview(null); onConfirm(); }
          }}
        />
      )}
    </section>
  );
}

export function DraftEditor({
  client, id, onSaved, state = "draft",
}: {
  client: BrowserSupabase;
  id: string;
  onSaved: (confirmed: boolean) => void;
  state?: CardState;
}) {
  const [review, setReview] = useState<ReviewData | null>(null);
  const [failure, setFailure] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function read() {
      try {
        const data = await loadReview(client, id, state, controller.signal);
        if (controller.signal.aborted) return;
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

    const fields = { ...review.draft.extracted_fields };
    for (const key of Object.keys(fields)) {
      const value = form.get(`field:${key}`);
      if (typeof value === "string") fields[key] = value.trim() ? value : null;
    }
    setSaving(true);
    setFailure("");
    try {
      const { data, error } = await client.from("cards").update({
        title, summary: String(form.get("summary")), category_id: String(form.get("category")),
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
    <div className="mt-5 grid gap-5 border-t border-stone-200 pt-5 md:grid-cols-2">
      <div>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">來源圖片</h3>
          <button className="button-secondary" onClick={() => setRefresh((current) => current + 1)}>重新載入圖片</button>
        </div>
        <div className="grid gap-3">
          {review.original != null && <details className="text-sm">
            <summary className="cursor-pointer">原始 AI 擷取</summary>
            <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all">{JSON.stringify(review.original, null, 2)}</pre>
          </details>}
          {review.previews.length === 0 && <p className="text-sm text-stone-600">沒有可顯示的原圖。</p>}
          {review.previews.map(({ id: imageId, url }, index) => url ? (
            <Image
              className="h-auto w-full rounded-lg border border-stone-200 object-contain"
              key={imageId} src={url} alt={`來源截圖 ${index + 1}`}
              width={520} height={520} unoptimized referrerPolicy="no-referrer"
            />
          ) : <p key={imageId} className="text-sm text-stone-600">無法預覽第 {index + 1} 張來源圖片。</p>)}
        </div>
      </div>
      <form className="grid content-start gap-3" onSubmit={save}>
        <label className="grid gap-1 text-sm font-medium">
          卡片標題
          <input className="input" name="title" defaultValue={review.draft.title} required maxLength={200} />
        </label>
        <label className="grid gap-1 text-sm font-medium">
          主類別
          <select className="input" name="category" required defaultValue={review.draft.category_id}>
            {review.categories.map(({ id, name }) => <option value={id} key={id}>{name}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-sm font-medium">
          摘要
          <textarea className="input" name="summary" rows={3} defaultValue={review.draft.summary} />
        </label>
        {Object.entries(review.draft.extracted_fields).map(([key, value]) => (
          (typeof value === "string" || value === null) && (
            <label className="grid gap-1 text-sm font-medium" key={key}>
              {fieldLabels[key] ?? key}
              <textarea className="input" name={`field:${key}`} rows={1} defaultValue={value ?? ""} />
            </label>
          )
        ))}
        {failure && <p role="alert" className="text-sm text-red-800">{failure}</p>}
        <div className="flex flex-wrap gap-2">
          <button type="submit" value="save" className="button-secondary" disabled={saving}>{state === "draft" ? "儲存草稿" : "儲存卡片"}</button>
          {state === "draft" && <button type="submit" value="confirm" className="button-primary" disabled={saving}>確認並收藏</button>}
        </div>
      </form>
    </div>
  );
}
