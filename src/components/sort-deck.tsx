import Image from "next/image";
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { presetCategories, type PresetCategory } from "@/contracts/analysis";
import { categoryNames } from "@/contracts/organization";

export type DeckPhoto = { file: File; url: string };
export type KeptPhoto = { file: File; category: PresetCategory | null };
type Decision = { keep: boolean; category: PresetCategory | null; from: number };

const swipeDistance = 80;

/** Lets the person drop or keep each photo before anything leaves the device. */
export function SortDeck({ photos, skipped, onDone }: {
  photos: DeckPhoto[];
  skipped: { name: string; reason: string }[];
  /** Receives the photos to import. An empty list imports nothing. */
  onDone: (kept: KeptPhoto[]) => void;
}) {
  const [decisions, setDecisions] = useState<Decision[]>([]);
  const [drag, setDrag] = useState(0);
  const [zoomed, setZoomed] = useState(false);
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

  function decide(keep: boolean, category: PresetCategory | null = null) {
    if (!photo) return;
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
    if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "ArrowLeft") decide(false);
    else if (event.key === "ArrowRight") decide(true);
    else if (event.key === "Backspace" && position) undo();
    else return;
    event.preventDefault();
  }

  function onPointerDown(event: PointerEvent) {
    if (!event.isPrimary || event.button !== 0) return;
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
        <h2 id="sort-heading" className="text-lg font-semibold">
          {photo ? <>挑照片 <span role="status">{position + 1} / {photos.length}</span></> : "挑完了"}
        </h2>
        <div className="flex gap-2">
          {position > 0 && <button className="button-secondary" onClick={undo}>上一張</button>}
          <button className="button-secondary" onClick={() => onDone([])}>取消</button>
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
          <button className="button-secondary" onClick={() => decide(false)}>← 不要</button>
          <button className="button-primary" onClick={() => decide(true)}>留下，AI 分類 →</button>
        </div>
        <div role="group" aria-labelledby="sort-categories" className="mt-3">
          <p id="sort-categories" className="text-sm text-[var(--muted)]">或直接留下並分到</p>
          <div className="mt-1 flex flex-wrap gap-2">
            {presetCategories.map((category) => <button key={category} className="category-chip min-h-11 cursor-pointer px-3 text-sm"
              onClick={() => decide(true, category)}>{categoryNames[category]}</button>)}
          </div>
        </div>
        <button className="mt-3 min-h-11 cursor-pointer text-sm underline" onClick={finishWithRest}>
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
