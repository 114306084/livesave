import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { kindOf, matchesPlan, noPlace, otherKind, placeOf, planSearch } from "@/contracts/browse";
import { fieldPreset } from "@/contracts/organization";
import { searchPatterns } from "@/contracts/search";
import { CardDetails } from "./card-details";
import { CardReader } from "./card-reader";
import { boardCards, HomeBoard, homeTiles, type LibraryCard, type LibraryCategory } from "./home-board";
import { Icon } from "./icon";
import { categoryTone, ScreenshotThumbnail } from "./screenshot-thumbnail";
import { adjust, closeOver, goTo, openOver, usePlace } from "./use-place";
import type { BrowserSupabase } from "./workspace";

type Group = LibraryCategory;
type CardRow = {
  id: string; title: string; summary: string; category_id: string; created_at: string;
  extracted_fields: Record<string, unknown>; card_images: { image_id: string }[];
};

const pageSize = 24;
// The API returns at most this many rows at a time.
const fetchSize = 1000;
const presetOrder = ["food", "travel", "lodging", "event", "shopping", "class_notes", "other"];
const shortNames: Record<string, string> = { event: "活動", shopping: "想買", class_notes: "筆記" };

function shortName({ name, preset_key }: Group) {
  return shortNames[preset_key ?? ""] ?? name;
}

/** Counts each value, the most common first and the catch-all last. */
function countBy(cards: LibraryCard[], read: (card: LibraryCard) => string, last: string) {
  const counts = new Map<string, number>();
  for (const card of cards) counts.set(read(card), (counts.get(read(card)) ?? 0) + 1);
  return [...counts].sort(([a, first], [b, second]) => Number(a === last) - Number(b === last) || second - first);
}

const cardPlace = (card: LibraryCard) => placeOf(card) ?? noPlace;
const cardKind = (card: LibraryCard) => kindOf(card) ?? otherKind;

export function LibraryPanel({
  client, userId, revision, keyword = "", drafts = 0, groupsOnly = false, onClear, onReview, onImport,
}: {
  client: BrowserSupabase;
  userId: string;
  revision: number;
  keyword?: string;
  drafts?: number;
  groupsOnly?: boolean;
  onClear?: () => void;
  onReview?: () => void;
  onImport?: () => void;
}) {
  const { category, collection, place, kind, all, card: cardId } = usePlace();
  const showAll = all === "1";
  // Pages and selections belong to one list. Another filter, or the back button, starts without them.
  const listKey = [category, collection, place, kind, all, keyword].join("|");
  const [pageOf, setPageOf] = useState({ list: "", page: 0 });
  const [selectingIn, setSelectingIn] = useState<string | null>(null);
  const page = pageOf.list === listKey ? pageOf.page : 0;
  const selecting = selectingIn === listKey;
  const setPage = (next: number) => setPageOf({ list: listKey, page: next });
  const [thumbnails, setThumbnails] = useState<Record<string, string>>({});
  const [rows, setRows] = useState<CardRow[]>([]);
  const [categories, setCategories] = useState<Group[]>([]);
  const [collections, setCollections] = useState<Group[]>([]);
  const [memberships, setMemberships] = useState<string[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [now] = useState(() => new Date());
  const scrollPosition = useRef(0);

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

  const plan = useMemo(() => planSearch(keyword), [keyword]);
  const lookup = plan.rest;

  useEffect(() => {
    if (groupsOnly) return;
    const abort = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const fields = "id,title,summary,category_id,created_at,extracted_fields,card_images(image_id)";
        const selection = collection ? `${fields},card_collections!inner(collection_id)` : fields;
        const found: CardRow[] = [];
        for (let more = true; more;) {
          let query = client.from("cards").select(selection).eq("state", "confirmed").is("merged_into_id", null).eq("merged_archive", false);
          if (collection) query = query.eq("card_collections.collection_id", collection);
          for (const pattern of searchPatterns(lookup)) query = query.ilike("search_normalized", pattern);
          const result = await query.order("created_at", { ascending: false }).order("id")
            .range(found.length, found.length + fetchSize - 1).abortSignal(abort.signal).overrideTypes<CardRow[], { merge: false }>();
          if (result.error) throw result.error;
          found.push(...result.data);
          more = result.data.length === fetchSize;
        }
        if (abort.signal.aborted) return;
        setRows(found);
        setSelected([]);
      } catch {
        if (!abort.signal.aborted) setError("無法搜尋收藏。");
      } finally {
        if (!abort.signal.aborted) setLoading(false);
      }
    }, 200);
    return () => { clearTimeout(timer); abort.abort(); };
  }, [client, lookup, collection, refresh, revision, groupsOnly]);

  const cards = useMemo(() => rows.map((row): LibraryCard => ({
    id: row.id, title: row.title, summary: row.summary, categoryId: row.category_id, createdAt: row.created_at,
    fields: row.extracted_fields, imageId: row.card_images[0]?.image_id ?? null,
    preset: fieldPreset(categories.find(({ id }) => id === row.category_id)?.preset_key, row.extracted_fields),
  })), [rows, categories]);
  const home = !category && !collection && !keyword.trim() && !showAll;
  const tiles = useMemo(() => home ? homeTiles(cards, categories, drafts, now) : [], [home, cards, categories, drafts, now]);
  const list = useMemo(() => {
    const matching = cards.filter((card) => (!category || card.categoryId === category) && matchesPlan(card, plan));
    const places = countBy(matching, cardPlace, noPlace);
    const inPlace = place ? matching.filter((card) => cardPlace(card) === place) : matching;
    const kinds = countBy(inPlace, cardKind, otherKind);
    return { places, kinds, all: matching.length, inPlace: inPlace.length, cards: kind ? inPlace.filter((card) => cardKind(card) === kind) : inPlace };
  }, [cards, category, plan, place, kind]);
  const lastPage = Math.max(0, Math.ceil(list.cards.length / pageSize) - 1);
  const shownPage = Math.min(page, lastPage);
  const shown = list.cards.slice(shownPage * pageSize, (shownPage + 1) * pageSize);
  const imageIds = [...new Set((home ? boardCards(tiles) : shown).flatMap(({ imageId }) => imageId ?? []))].sort().join();

  useEffect(() => {
    if (!imageIds) return;
    const abort = new AbortController();
    async function loadThumbnails() {
      const { data } = await client.from("images").select("id,object_path").in("id", imageIds.split(",")).abortSignal(abort.signal);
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
  }, [client, imageIds]);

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
    }
  }

  function show(next: { category?: string; collection?: string; all?: boolean }) {
    goTo({ category: next.category, collection: next.collection, all: next.all ? "1" : "", search: keyword ? "1" : "" });
    stopSelecting();
  }

  function stopSelecting() {
    setSelectingIn(null);
    setSelected([]);
  }

  function choosePlace(next: string) {
    // Keep the kind only where the new place still has one.
    const kept = cards.some((card) => (!category || card.categoryId === category) && matchesPlan(card, plan) &&
      (!next || cardPlace(card) === next) && cardKind(card) === kind);
    adjust({ place: next, kind: kept ? kind : "" });
  }

  function openCard(id: string) {
    if (!cardId) scrollPosition.current = window.scrollY;
    setMemberships([]);
    openOver("card", id);
  }

  const closeCard = () => closeOver("card");

  useEffect(() => {
    if (!cardId) return;
    // On a phone the card replaces the list, so the list has to find its old position again.
    return () => {
      const next = new URLSearchParams(window.location.search);
      if (!next.has("card") && !next.has("view") && window.matchMedia("(width < 64rem)").matches) {
        requestAnimationFrame(() => window.scrollTo(0, scrollPosition.current));
      }
    };
  }, [cardId]);

  if (groupsOnly) {
    return (
      <section className="panel" aria-labelledby="library-heading">
        <h2 className="text-xl font-black" id="library-heading">分類與收藏集合</h2>
        {error && <p role="alert" className="mt-2 text-red-800">{error}</p>}
        {saved && <p role="status" className="mt-2 paper-feedback">{saved}</p>}
        <div className="mt-5 grid gap-6 md:grid-cols-2">
          <GroupForm label="自訂類別" groups={categories.filter((group) => !group.preset_key)} busy={busy}
            onSubmit={(event) => void saveGroup(event, "categories")} />
          <GroupForm label="收藏集合" groups={collections} busy={busy} onSubmit={(event) => void saveGroup(event, "collections")} />
        </div>
      </section>
    );
  }

  const current = categories.find(({ id }) => id === category);
  const order = ({ preset_key }: Group) => preset_key ? presetOrder.indexOf(preset_key) : presetOrder.length;
  const subject = kind === otherKind ? `其他${current ? shortName(current) : "收藏"}`
    : kind || (current ? shortName(current) : keyword.trim() || collections.find(({ id }) => id === collection)?.name || "全部收藏");
  const heading = place ? `${place}的${subject}` : subject;
  const hasPlaces = place || list.places.some(([name]) => name !== noPlace);
  const hasKinds = kind || list.kinds.some(([name]) => name !== otherKind);

  return (
    <section aria-labelledby="library-heading">
      <h2 className="sr-only" id="library-heading">收藏庫</h2>
      {error && <p role="alert" className="mb-3 text-red-800">{error}</p>}
      {saved && <p role="status" className="mb-3 paper-feedback">{saved}</p>}
      <div className="library" data-open={cardId ? true : undefined}>
        <div className="library-main">
          <div className="flex items-center gap-2 overflow-x-auto pb-1 lg:flex-wrap lg:overflow-visible">
            <div className="flex gap-2 lg:flex-wrap" role="group" aria-label="類別篩選">
              <button aria-pressed={!category} data-tone="all" className="category-chip"
                onClick={() => show({ collection, all: !home && showAll })}>全部</button>
              {[...categories].sort((a, b) => order(a) - order(b)).map((group) => (
                <button key={group.id} aria-pressed={category === group.id} data-tone={categoryTone(group.preset_key)} className="category-chip"
                  onClick={() => show({ collection, category: category === group.id ? "" : group.id })}>
                  <Icon name={categoryTone(group.preset_key)} size={18} />{shortName(group)}</button>
              ))}
            </div>
            {collections.length > 0 && <select className="input min-h-11 max-w-36 shrink-0" aria-label="集合篩選" value={collection}
              onChange={(event) => show({ category, collection: event.target.value })}>
              <option value="">全部集合</option>
              {collections.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select>}
          </div>

          {loading && !rows.length ? <p role="status" className="mt-6">正在讀取收藏…</p> : home ? <>
            {cards.length === 0 && <div className="panel mt-4 text-center">
              <p className="text-lg font-black">還沒有收藏</p>
              <p className="mt-1 text-sm text-[var(--muted)]">加幾張截圖，整理好就會出現在這裡。</p>
              <button className="button-primary mt-4" onClick={onImport}>選幾張截圖</button>
            </div>}
            {tiles.length > 0 && categories.length > 0 && <HomeBoard tiles={tiles} thumbnails={thumbnails} now={now} onOpen={openCard}
              onCategory={(id) => show({ category: id })} onReview={() => onReview?.()} />}
            {cards.length > 0 && <button className="button-secondary mx-auto mt-5 block" onClick={() => {
              show({ all: true });
              window.scrollTo(0, 0);
            }}>看全部 {cards.length} 張</button>}
          </> : <>
            <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1">
              <h3 className="min-w-0 text-2xl font-black break-words">{heading}</h3>
              <span className="text-[var(--muted)]">{list.cards.length} 張</span>
              <span className="ml-auto flex gap-2">
                {keyword && <button className="button-secondary" onClick={onClear}>清除搜尋</button>}
                {(selecting || list.cards.length > 0) && <button className="button-secondary" aria-pressed={selecting}
                  onClick={() => selecting ? stopSelecting() : setSelectingIn(listKey)}>{selecting ? "取消選取" : "選取"}</button>}
              </span>
            </div>
            {hasPlaces && <Facets label="地點" value={place} total={list.all} options={list.places} onChange={choosePlace} />}
            {hasKinds && <Facets label="種類" value={kind} total={list.inPlace} options={list.kinds}
              onChange={(next) => adjust({ kind: next })} />}
            {list.cards.length === 0 && <p className="mt-6">沒有符合的收藏。</p>}
            <ul className="photo-grid">
              {shown.map((card) => {
                const group = categories.find(({ id }) => id === card.categoryId);
                const tags = [placeOf(card), kindOf(card)].filter(Boolean).join("，") || (group && shortName(group));
                const dish = card.preset === "food" ? card.fields.dish : null;
                const note = [dish, card.fields.price].filter((value) => typeof value === "string" && value.trim()).join(" ") || card.summary;
                return (
                  <li key={card.id} id={`card-${card.id}`} className="photo-card" data-tone={categoryTone(group?.preset_key)}>
                    {selecting && <input className="photo-check" type="checkbox" aria-label={`選取收藏 ${card.title}`} checked={selected.includes(card.id)}
                      onChange={(event) => setSelected((ids) => event.target.checked ? [...ids, card.id] : ids.filter((id) => id !== card.id))} />}
                    <button aria-pressed={cardId === card.id} onClick={() => cardId === card.id ? closeCard() : openCard(card.id)}>
                      <span className="photo-frame"><ScreenshotThumbnail url={thumbnails[card.imageId ?? ""]} title={card.title}
                        category={group?.preset_key} hasSource={card.imageId !== null} /></span>
                      <span className="line-clamp-2 font-black">{card.title}</span>
                      {note && <span className="line-clamp-2 text-sm text-[var(--muted)]">{note}</span>}
                      {tags && <span className="tag">{tags}</span>}
                    </button>
                  </li>
                );
              })}
            </ul>
            {lastPage > 0 && <div className="mt-5 flex items-center justify-center gap-3">
              <button className="button-secondary" disabled={!shownPage || loading} onClick={() => setPage(shownPage - 1)}>上一頁</button>
              <span className="text-sm">{shownPage + 1} / {lastPage + 1}</span>
              <button className="button-secondary" disabled={shownPage === lastPage || loading} onClick={() => setPage(shownPage + 1)}>下一頁</button>
            </div>}
            {selecting && selected.length > 0 && (
              <form className="floating-bar" onSubmit={(event) => {
                event.preventDefault();
                const choice = String(new FormData(event.currentTarget).get("category"));
                void mutate("已重新分類。", () => client.from("cards").update({ category_id: choice }).in("id", selected).eq("state", "confirmed").is("merged_into_id", null).eq("merged_archive", false))
                  .then((changed) => { if (changed) stopSelecting(); });
              }}>
                <label className="grid min-w-0 flex-1 gap-1 text-sm">選取卡片的新類別
                  <select required name="category" className="input" defaultValue="">
                    <option value="">選擇類別</option>
                    {categories.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
                  </select>
                </label>
                <button type="submit" className="button-primary" disabled={busy}>批次改類別（{selected.length}）</button>
              </form>
            )}
          </>}
        </div>
        {cardId && (
          <CardDetails key={cardId} label="收藏內容" closeLabel="關閉" onClose={closeCard}>
            <CardReader client={client} id={cardId} onChanged={(message) => {
              setSaved(message);
              setRefresh((value) => value + 1);
            }} />
            {collections.length > 0 && <fieldset className="mt-4 flex flex-wrap gap-4" disabled={busy}>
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
            </fieldset>}
            <button className="button-secondary mt-4" disabled={busy} onClick={async () => {
              if (!window.confirm("確定刪除此卡片？原始截圖會保留。")) return;
              if (await mutate("已刪除卡片。", async () => {
                const result = await client.from("cards").delete().eq("id", cardId).eq("state", "confirmed")
                  .is("merged_into_id", null).eq("merged_archive", false).select("id").maybeSingle();
                return { error: result.error ?? (result.data?.id === cardId ? null : new Error("No card deleted")) };
              }, "未刪除卡片。請重新整理，或先拆分仍在合併中的卡片。")) closeCard();
            }}>刪除卡片</button>
          </CardDetails>
        )}
      </div>
    </section>
  );
}

function Facets({ label, value, total, options, onChange }: {
  label: string; value: string; total: number; options: [name: string, count: number][]; onChange: (value: string) => void;
}) {
  return (
    <div className="mt-3 flex items-center gap-3" role="group" aria-label={label}>
      <span className="shrink-0 text-sm text-[var(--muted)]" aria-hidden="true">{label}</span>
      <div className="flex gap-2 overflow-x-auto py-1 lg:flex-wrap">
        <button className="facet" aria-pressed={!value} onClick={() => onChange("")}>全部 {total}</button>
        {options.map(([name, count]) => <button key={name} className="facet" aria-pressed={value === name}
          onClick={() => onChange(value === name ? "" : name)}>{name} {count}</button>)}
      </div>
    </div>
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
