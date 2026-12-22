import { categoryTheme, ScreenshotThumbnail } from "./screenshot-thumbnail";
import { cardHighlights } from "@/contracts/organization";
import type { PresetCategory } from "@/contracts/analysis";
import { useEffect, useState, type FormEvent } from "react";
import { SmartActions } from "./smart-actions";
import { CardDetails, DraftEditor, fieldLabels, returnToCard } from "./review-panel";
import { searchPatterns } from "@/contracts/search";
import type { BrowserSupabase } from "./workspace";

type Group = { id: string; name: string; preset_key?: string | null };
type CardListItem = {
  id: string; title: string; summary: string; category_id: string; archive_method: "manual" | "automatic" | null; human_reviewed_at: string | null;
  extracted_fields: Record<string, unknown>; card_images: { image_id: string }[];
};

const pageSize = 25;

export function LibraryPanel({ client, userId, revision, initialCardId = null, groupsOnly = false }: {
  client: BrowserSupabase;
  userId: string;
  revision: number;
  groupsOnly?: boolean;
  initialCardId?: string | null;
}) {
  const [thumbnails, setThumbnails] = useState<Record<string, string>>({});
  const [cards, setCards] = useState<CardListItem[]>([]);
  const [categories, setCategories] = useState<Group[]>([]);
  const [collections, setCollections] = useState<Group[]>([]);
  const [memberships, setMemberships] = useState<string[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [cardId, setCardId] = useState<string | null>(initialCardId);
  const [keyword, setKeyword] = useState("");
  const [category, setCategory] = useState("");
  const [collection, setCollection] = useState("");
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const abort = new AbortController();
    async function read() {
      try {
        const [categoryResult, collectionResult] = await Promise.all([
          client.from("categories").select("id,name,preset_key").order("name").abortSignal(abort.signal),
          client.from("collections").select("id,name").order("name").abortSignal(abort.signal),
        ]);
        if (categoryResult.error || collectionResult.error) throw new Error();
        if (abort.signal.aborted) return;
        setCategories(categoryResult.data);
        setCollections(collectionResult.data);
      } catch {
        if (!abort.signal.aborted) setError("無法載入分類與集合。");
      }
    }
    void read();
    return () => abort.abort();
  }, [client, refresh]);

  useEffect(() => {
    if (groupsOnly) return;
    const abort = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const fields = "id,title,summary,category_id,archive_method,human_reviewed_at,extracted_fields,card_images(image_id)";
        const selection = collection ? `${fields},card_collections!inner(collection_id)` : fields;
        let query = client.from("cards").select(selection).eq("state", "confirmed").is("merged_into_id", null).eq("merged_archive", false);
        if (category) query = query.eq("category_id", category);
        if (collection) query = query.eq("card_collections.collection_id", collection);
        for (const pattern of searchPatterns(keyword)) query = query.ilike("search_normalized", pattern);
        const start = page * pageSize;
        const result = await query.order("created_at", { ascending: false }).order("id")
          .range(start, start + pageSize).abortSignal(abort.signal).overrideTypes<CardListItem[], { merge: false }>();
        if (result.error) throw result.error;
        if (abort.signal.aborted) return;
        setHasMore(result.data.length > pageSize);
        setCards(result.data.slice(0, pageSize));
        setSelected([]);
      } catch {
        if (!abort.signal.aborted) setError("無法搜尋收藏。");
      } finally {
        if (!abort.signal.aborted) setLoading(false);
      }
    }, 200);
    return () => { clearTimeout(timer); abort.abort(); };
  }, [client, keyword, category, collection, page, refresh, revision, groupsOnly]);

  useEffect(() => {
    const ids = [...new Set(cards.flatMap(({ card_images }) => card_images[0]?.image_id ?? []))];
    if (!ids.length) return;
    const abort = new AbortController();
    async function loadThumbnails() {
      const { data } = await client.from("images").select("id,object_path").in("id", ids).abortSignal(abort.signal);
      if (!data?.length || abort.signal.aborted) return;
      const signed = await client.storage.from("screenshots").createSignedUrls(data.map(({ object_path }) => object_path), 300);
      const urls = new Map(signed.data?.map(({ path, signedUrl }) => [path, signedUrl]));
      if (!abort.signal.aborted) setThumbnails(Object.fromEntries(data.flatMap(({ id, object_path }) => {
        const url = urls.get(object_path);
        return url ? [[id, url]] : [];
      })));
    }
    void loadThumbnails();
    const timer = setInterval(() => void loadThumbnails(), 240_000);
    return () => { abort.abort(); clearInterval(timer); };
  }, [client, cards]);

  useEffect(() => {
    if (!cardId) return;
    const abort = new AbortController();
    void client.from("card_collections").select("collection_id").eq("card_id", cardId)
      .abortSignal(abort.signal).then(({ data, error }) => {
        if (abort.signal.aborted) return;
        if (error) setError("無法載入這張卡片的集合。");
        else setMemberships(data.map(({ collection_id }) => collection_id));
      });
    return () => abort.abort();
  }, [client, cardId, refresh]);

  async function mutate(
    message: string,
    change: () => PromiseLike<{ error: unknown }>,
    failure = "無法完成操作。請確認名稱沒有重複，刪除前先移出該類別的卡片。",
  ) {
    setBusy(true);
    setError("");
    setSaved("");
    try {
      const result = await change();
      if (result.error) throw result.error;
      setSaved(message);
      setRefresh((current) => current + 1);
      return true;
    } catch {
      setError(failure);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function saveGroup(event: FormEvent<HTMLFormElement>, table: "categories" | "collections") {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const id = String(fields.get("id") ?? "");
    const name = String(fields.get("name") ?? "").trim();
    const deleting = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "delete";
    if (deleting ? !id : !name) return;
    if (deleting && !window.confirm("確定刪除這個項目？")) return;
    const changed = await mutate(deleting ? "已刪除。" : "已儲存。", () => {
      const target = client.from(table);
      if (deleting) return target.delete().eq("id", id);
      return id ? target.update({ name }).eq("id", id) : target.insert({ user_id: userId, name });
    });
    if (changed) {
      form.reset();
      if (deleting && id === category) setCategory("");
      if (deleting && id === collection) setCollection("");
    }
  }

  function actionCard(card: CardListItem) {
    const category = categories.find(({ id }) => id === card.category_id)?.preset_key as PresetCategory | undefined;
    return { id: card.id, fields: card.extracted_fields, category: category ?? null, imageIds: card.card_images.map(({ image_id }) => image_id) };
  }

  const openedCard = cards.find(({ id }) => id === cardId);

  return (
    <section className="panel" aria-labelledby="library-heading">
      <h2 className="text-xl font-semibold" id="library-heading">{groupsOnly ? "分類與收藏集合" : "收藏庫"}</h2>
      {error && <p role="alert" className="mt-2 text-red-800">{error}</p>}
      {saved && <p role="status" className="mt-2 paper-feedback">{saved}</p>}
      {!groupsOnly && <>
      <div className="mt-4 grid gap-3 lg:grid-cols-3">
        <label className="grid gap-1 text-sm">搜尋收藏
          <input className="input" type="search" value={keyword} onChange={(event) => { setKeyword(event.target.value); setPage(0); }} />
        </label>
        <label className="grid gap-1 text-sm">類別篩選
          <select className="input" value={category} onChange={(event) => { setCategory(event.target.value); setPage(0); }}>
            <option value="">全部類別</option>
            {categories.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-sm">集合篩選
          <select className="input" value={collection} onChange={(event) => { setCollection(event.target.value); setPage(0); }}>
            <option value="">全部集合</option>
            {collections.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
      </div>
      <div className="mt-4 flex max-w-full gap-2 overflow-x-auto pb-2 lg:flex-wrap" role="group" aria-label="預設類別捷徑">
        {categories.filter(({ preset_key }) => preset_key).map(({ id, name, preset_key }) => (
          <button key={id} aria-pressed={category === id} data-tone={categoryTheme(preset_key).color} className="category-chip min-h-11 shrink-0 whitespace-nowrap px-3 py-2 text-sm"
            onClick={() => { setCategory(category === id ? "" : id); setPage(0); }}><span aria-hidden="true" className="mr-1">{categoryTheme(preset_key).icon}</span>{name}</button>
        ))}
      </div>
      {cardId && (
        <CardDetails key={cardId} label="收藏內容" closeLabel="關閉" onClose={() => {
          setCardId(null);
          returnToCard(`card-${cardId}`);
        }}>
          {openedCard && <div id="smart-action-details" tabIndex={-1} className="mt-4">
            <SmartActions card={actionCard(openedCard)} />
          </div>}
          <DraftEditor client={client} id={cardId} state="confirmed" onSaved={() => {
            setSaved("已儲存卡片。");
            setRefresh((current) => current + 1);
          }} />
          <fieldset className="mt-4 flex flex-wrap gap-4" disabled={busy}>
            <legend className="font-medium">卡片集合</legend>
            {collections.map(({ id, name }) => <label className="flex items-center gap-2" key={id}>
              <input type="checkbox" checked={memberships.includes(id)} onChange={(event) => {
                const checked = event.target.checked;
                const previous = memberships;
                setMemberships(checked ? [...memberships, id] : memberships.filter((value) => value !== id));
                void mutate("已更新集合。", () => checked
                  ? client.from("card_collections").insert({ user_id: userId, card_id: cardId, collection_id: id })
                  : client.from("card_collections").delete().eq("card_id", cardId).eq("collection_id", id))
                  .then((changed) => { if (!changed) setMemberships(previous); });
              }} />{name}
            </label>)}
          </fieldset>
          <button className="button-secondary mt-4" disabled={busy} onClick={async () => {
            if (!window.confirm("確定刪除此卡片？原始截圖會保留。")) return;
            if (await mutate("已刪除卡片。", async () => {
              const result = await client.from("cards").delete().eq("id", cardId).eq("state", "confirmed")
                .is("merged_into_id", null).eq("merged_archive", false).select("id").maybeSingle();
              return { error: result.error ?? (result.data?.id === cardId ? null : new Error("No card deleted")) };
            }, "未刪除卡片。請重新整理，或先拆分仍在合併中的卡片。")) setCardId(null);
          }}>刪除卡片</button>
        </CardDetails>
      )}
      <div className="mt-3 min-h-9">
        {loading ? <p role="status">正在讀取收藏…</p> : cards.length === 0 ? <p>沒有符合的收藏。</p> : (
          <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {cards.map((card) => {
              const group = categories.find(({ id }) => id === card.category_id);
              const image = thumbnails[card.card_images[0]?.image_id];
              const keys = cardHighlights[group?.preset_key as PresetCategory] ?? [];
              return (
              <li key={card.id} id={`card-${card.id}`} className="library-card flex min-w-0 flex-col">
                <input
                  className="absolute top-3 right-3 z-10 size-5 rounded bg-white shadow" type="checkbox" aria-label={`選取收藏 ${card.title}`} checked={selected.includes(card.id)}
                  onChange={(event) => setSelected((ids) => event.target.checked ? [...ids, card.id] : ids.filter((id) => id !== card.id))}
                />
                <div className="flex min-w-0 flex-1 flex-col">
                <button className="grid min-w-0 flex-1 content-start break-words text-left" aria-pressed={cardId === card.id} onClick={() => {
                  setMemberships([]);
                  setCardId(card.id === cardId ? null : card.id);
                }}>
                  <span className="album-photo"><ScreenshotThumbnail url={image} title={card.title} category={group?.preset_key} hasSource={card.card_images.length > 0} /></span>
                  <span className="grid min-w-0 gap-1.5 p-4">
                    {group && <span className="category-chip w-fit px-2.5 py-1 text-xs" data-tone={categoryTheme(group.preset_key).color}>{group.name}</span>}
                    <span className="text-xs text-[var(--muted)]">{card.human_reviewed_at || card.archive_method === "manual" ? "已人工確認或修改" : card.archive_method === "automatic" ? "自動整理・待人工核實" : ""}</span>
                    <span className="block font-semibold">{card.title}</span>
                    {card.summary && <span className="line-clamp-2 text-sm text-stone-600">{card.summary}</span>}
                    {keys.map((key) => {
                      const value = card.extracted_fields[key];
                      return typeof value === "string" && value.trim()
                        ? <span className="block truncate text-xs text-stone-600" key={key}>{fieldLabels[key]} · {value}</span> : null;
                    })}
                  </span>
                </button>
                <div className="px-4 pb-4 empty:hidden"><SmartActions card={actionCard(card)} primary openDetails={() => {
                  setMemberships([]);
                  setCardId(card.id);
                  requestAnimationFrame(() => document.getElementById("smart-action-details")?.focus());
                }} /></div>
                </div>
              </li>
            ); })}
          </ul>
        )}
      </div>
      {(page > 0 || hasMore) && <div className="mt-2 flex gap-2">
        <button className="button-secondary" disabled={!page || loading} onClick={() => setPage(page - 1)}>上一頁</button>
        <button className="button-secondary" disabled={!hasMore || loading} onClick={() => setPage(page + 1)}>下一頁</button>
      </div>}
      {selected.length > 0 && (
        <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(event) => {
          event.preventDefault();
          const choice = String(new FormData(event.currentTarget).get("category"));
          void mutate("已重新分類。", () => client.from("cards").update({ category_id: choice }).in("id", selected).eq("state", "confirmed").is("merged_into_id", null).eq("merged_archive", false));
        }}>
          <label className="grid gap-1 text-sm">選取卡片的新類別
            <select required name="category" className="input" defaultValue="">
              <option value="">選擇類別</option>
              {categories.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          <button type="submit" className="button-primary" disabled={busy}>批次改類別</button>
        </form>
      )}
      </>}
      {groupsOnly && <div className="mt-5 grid gap-4 border-t border-stone-200 pt-4 md:grid-cols-2">
        <GroupForm label="自訂類別" groups={categories.filter((group) => !group.preset_key)} busy={busy}
          onSubmit={(event) => void saveGroup(event, "categories")} />
        <GroupForm label="收藏集合" groups={collections} busy={busy} onSubmit={(event) => void saveGroup(event, "collections")} />
      </div>}
    </section>
  );
}

function GroupForm({ label, groups, busy, onSubmit }: {
  label: string;
  groups: Group[];
  busy: boolean;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  return (
    <form className="grid gap-2" onSubmit={onSubmit}>
      <label className="grid gap-1 text-sm">{label}
        <select name="id" className="input" defaultValue="">
          <option value="">新增</option>
          {groups.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label>
      <label className="grid gap-1 text-sm">{label}名稱
        <input className="input" name="name" maxLength={80} />
      </label>
      <div className="flex gap-2">
        <button className="button-secondary" type="submit" value="save" disabled={busy}>儲存{label}</button>
        <button className="button-secondary" type="submit" value="delete" disabled={busy}>刪除{label}</button>
      </div>
    </form>
  );
}
