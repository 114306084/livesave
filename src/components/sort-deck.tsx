import Image from "next/image";
import { useEffect, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent, type PointerEvent } from "react";
import { presetCategories } from "@/contracts/analysis";
import type { ChosenCategory } from "@/contracts/imports";
import { categoryTone } from "./screenshot-thumbnail";
import { categoryNames } from "@/contracts/organization";
import type { BrowserSupabase } from "./workspace";

export type DeckPhoto = { file: File; url: string };
export type KeptPhoto = { file: File; category: ChosenCategory | null };
type Decision = { keep: boolean; category: ChosenCategory | null; from: number };

const swipeDistance = 80;

/** Lets the person drop or keep each photo before anything leaves the device. */
export function SortDeck({ client, userId, photos, skipped, onDone }: {
  client: BrowserSupabase;
  userId: string;
  photos: DeckPhoto[];
  skipped: { name: string; reason: string }[];
  /** Receives the photos to import. An empty list imports nothing. */
  onDone: (kept: KeptPhoto[]) => void;
}) {
  const [decisions, setDecisions] = useState<Decision[]>([]);
  const [drag, setDrag] = useState(0);
  const [zoomed, setZoomed] = useState(false);
  const [custom, setCustom] = useState<{ id: string; name: string }[]>([]);
  const [naming, setNaming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [categoryError, setCategoryError] = useState("");
  const dragStart = useRef<number | null>(null);
  const section = useRef<HTMLElement>(null);
  const position = decisions.length;
  const photo = photos.at(position);
  const next = photos.at(position + 1);
  const last = decisions.at(-1);
  const kept = photos.flatMap(({ file }, index) =>
    decisions[index]?.keep ? [{ file, category: decisions[index].category }] : []);

  // Keeps the arrow keys working at the start and after a focused button goes away.
  useEffect(() => {
    if (!section.current?.contains(document.activeElement)) section.current?.focus();
  }, [position]);

  useEffect(() => {
    const abort = new AbortController();
    void client.from("categories").select("id,name").is("preset_key", null).order("name").abortSignal(abort.signal)
      .then(({ data, error }) => {
        if (abort.signal.aborted) return;
        if (error) setCategoryError("無法載入你的自訂類別，仍可使用預設類別。");
        else setCustom(data);
      });
    return () => abort.abort();
  }, [client]);

  async function addCategory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get("name")).trim();
    if (!name || saving) return;
    const known = [...presetCategories.map((id) => ({ id: id as string, name: categoryNames[id] })), ...custom]
      .find((category) => category.name === name);
    if (known) {
      decide(true, known.id);
      return;
    }
    setSaving(true);
    setCategoryError("");
    try {
      const { data, error } = await client.from("categories").insert({ user_id: userId, name }).select("id,name").single();
      if (error) throw error;
      setCustom((current) => [...current, data]);
      decide(true, data.id);
    } catch {
      setCategoryError("無法新增類別，請再試一次。");
    } finally {
      setSaving(false);
    }
  }

  function decide(keep: boolean, category: ChosenCategory | null = null) {
    if (!photo) return;
    setNaming(false);
    setCategoryError("");
    setDecisions([...decisions, { keep, category, from: drag }]);
    setDrag(0);
    dragStart.current = null;
  }

  function undo() {
    setDecisions(decisions.slice(0, -1));
    setDrag(0);
  }

  function finishWithRest() {
    onDone([...kept, ...photos.slice(position).map(({ file }) => ({ file, category: null }))]);
  }

  function onKeyDown(event: KeyboardEvent) {
    if (saving || event.target instanceof HTMLInputElement) return;
    if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "ArrowLeft") decide(false);
    else if (event.key === "ArrowRight") decide(true);
    else if (event.key === "Backspace" && position) undo();
    else return;
    event.preventDefault();
  }

  function onPointerDown(event: PointerEvent) {
    if (saving || !event.isPrimary || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragStart.current = event.clientX;
  }

  function onPointerMove(event: PointerEvent) {
    if (event.isPrimary && dragStart.current !== null) setDrag(event.clientX - dragStart.current);
  }

  function onPointerUp(event: PointerEvent) {
    if (!event.isPrimary || dragStart.current === null) return;
    if (Math.abs(drag) >= swipeDistance) decide(drag > 0);
    else cancelDrag();
  }

  function cancelDrag() {
    dragStart.current = null;
    setDrag(0);
  }

  return (
    <section ref={section} tabIndex={-1} onKeyDown={onKeyDown} aria-labelledby="sort-heading" className="panel outline-none">
      <div className="flex items-center justify-between gap-2">
        <h2 id="sort-heading" className="text-xl font-black">
          {photo ? <>挑照片 <span role="status">{position + 1} / {photos.length}</span></> : "挑完了"}
        </h2>
        <div className="flex gap-2">
          {position > 0 && <button className="button-secondary" disabled={saving} onClick={undo}>上一張</button>}
          <button className="button-secondary" disabled={saving} onClick={() => onDone([])}>取消</button>
        </div>
      </div>
      {skipped.length > 0 && <details className="mt-2 text-sm text-red-800">
        <summary className="cursor-pointer">有 {skipped.length} 張無法匯入</summary>
        <ul className="mt-1 list-disc pl-5">
          {skipped.map(({ name, reason }, index) => <li key={index} className="break-all">{name}（{reason}）</li>)}
        </ul>
      </details>}

      {photo ? <>
        <div className="sort-stage mt-3" data-zoomed={zoomed || undefined}>
          {next && <div key={next.url} className="sort-card" aria-hidden="true"><Image src={next.url} alt="" fill unoptimized /></div>}
          <div key={photo.url} className="sort-card sort-card--current" data-dragging={drag !== 0 || undefined}
            style={{ transform: `translateX(${drag}px) rotate(${drag / 25}deg)` }}
            onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={cancelDrag}>
            <Image src={photo.url} alt={`第 ${position + 1} 張：${photo.file.name}`} fill unoptimized draggable={false} />
            {Math.abs(drag) >= swipeDistance / 2 && <span className="sort-stamp" data-keep={drag > 0}>{drag > 0 ? "留下" : "不要"}</span>}
          </div>
          {last && <div key={`left-${position}`} className="sort-card sort-card--leaving" aria-hidden="true"
            style={{ "--from": `${last.from}px`, "--to": last.keep ? "120%" : "-120%" } as CSSProperties}>
            <Image src={photos[position - 1].url} alt="" fill unoptimized />
          </div>}
          <button className="button-secondary sort-zoom" aria-pressed={zoomed} onClick={() => setZoomed(!zoomed)}>放大</button>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <button className="button-secondary" disabled={saving} onClick={() => decide(false)}>← 不要</button>
          <button className="button-primary" disabled={saving} onClick={() => decide(true)}>留下，AI 分類 →</button>
        </div>
        <div role="group" aria-labelledby="sort-categories" className="mt-3">
          <p id="sort-categories" className="text-sm text-[var(--muted)]">或直接留下並分到</p>
          <div className="mt-1 flex flex-wrap gap-2">
            {[...presetCategories.map((id) => ({ id, name: categoryNames[id] })), ...custom].map(({ id, name }) =>
              <button key={id} className="category-chip max-w-full truncate" data-tone={categoryTone(id)} disabled={saving}
                onClick={() => decide(true, id)}>{name}</button>)}
            {!naming && <button className="button-secondary" onClick={() => setNaming(true)}>＋ 新增類別</button>}
          </div>
          {naming && <form className="mt-2 flex flex-wrap gap-2" onSubmit={(event) => void addCategory(event)}>
            <input className="input min-h-11 flex-1" name="name" aria-label="新類別名稱" placeholder="例如：約會、送禮" maxLength={80} required autoFocus />
            <button className="button-primary" disabled={saving}>新增並留下</button>
            <button type="button" className="button-secondary" disabled={saving} onClick={() => setNaming(false)}>取消新增</button>
          </form>}
          {categoryError && <p role="alert" className="mt-2 text-sm text-red-800">{categoryError}</p>}
        </div>
        <button className="mt-3 min-h-11 cursor-pointer text-sm underline" disabled={saving} onClick={finishWithRest}>
          {position ? `剩下 ${photos.length - position} 張都留下，開始整理` : `不挑了，${photos.length} 張全部交給 AI`}
        </button>
      </> : <>
        <p role="status" className="mt-3">留下 {kept.length} 張，不要 {photos.length - kept.length} 張。</p>
        {kept.length < photos.length && <p className="mt-1 text-sm text-[var(--muted)]">不要的不會上傳。手機相簿裡的原圖還在，要刪請到相簿刪。</p>}
        <button className="button-primary mt-4" onClick={() => onDone(kept)}>
          {kept.length ? `開始整理 ${kept.length} 張` : "完成"}
        </button>
      </>}
    </section>
  );
}
