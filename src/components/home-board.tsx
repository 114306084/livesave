import { useState, type CSSProperties, type ReactNode } from "react";
import type { PresetCategory } from "@/contracts/analysis";
import { countdown, type BrowseCard } from "@/contracts/browse";
import { tileSizes } from "./home-tiles";
import { Icon } from "./icon";
import { categoryTone, ScreenshotThumbnail } from "./screenshot-thumbnail";
import { layOutTiles, type TilePosition } from "./tile-layout";

export type LibraryCard = BrowseCard & { id: string; categoryId: string; imageId: string | null };
export type LibraryCategory = { id: string; name: string; preset_key?: string | null };

const headings: Record<PresetCategory, string> = {
  food: "想吃", travel: "想去", lodging: "想住", event: "想參加", shopping: "考慮買", class_notes: "想再看", other: "其他",
};
const boardOrder: PresetCategory[] = ["travel", "shopping", "food", "event", "lodging", "class_notes", "other"];

type Tile = { id: string; size: string } & (
  | { kind: "hero"; card: LibraryCard }
  | { kind: "review"; count: number }
  | { kind: "category"; category: LibraryCategory; cards: LibraryCard[]; total: number }
);

/** Chooses what the front page shows. Categories without cards get no tile. */
export function homeTiles(cards: LibraryCard[], categories: LibraryCategory[], drafts: number, now: Date): Tile[] {
  if (!cards.length) return drafts ? [{ id: "review", size: "review", kind: "review", count: drafts }] : [];
  const closing = cards.flatMap((card) => {
    const left = countdown(card, now);
    return left ? [{ card, days: left.days }] : [];
  }).sort((a, b) => a.days - b.days)[0];
  const hero = closing?.card ?? cards[0];
  const rank = ({ preset_key }: LibraryCategory) => preset_key ? boardOrder.indexOf(categoryTone(preset_key)) : boardOrder.length;
  const groups: Tile[] = [...categories].sort((a, b) => rank(a) - rank(b)).flatMap((category) => {
    const all = cards.filter((card) => card.categoryId === category.id);
    const own = all.filter((card) => card !== hero);
    return own.length
      ? [{ id: category.id, size: category.preset_key ?? "other", kind: "category", category, cards: own, total: all.length }] : [];
  });
  const review: Tile[] = drafts ? [{ id: "review", size: "review", kind: "review", count: drafts }] : [];
  return [{ id: "hero", size: "hero", kind: "hero", card: hero }, ...groups.slice(0, 2), ...review, ...groups.slice(2)];
}

/** The cards whose screenshots the board shows. */
export function boardCards(tiles: Tile[]) {
  return tiles.flatMap((tile) => tile.kind === "hero" ? [tile.card] : tile.kind === "category" ? tile.cards.slice(0, 2) : []);
}

export function HomeBoard({ tiles, thumbnails, now, onOpen, onCategory, onReview }: {
  tiles: Tile[]; thumbnails: Record<string, string>; now: Date;
  onOpen: (id: string) => void; onCategory: (id: string) => void; onReview: () => void;
}) {
  const [wordy, setWordy] = useState<string[]>([]);
  const position = (screen: "phone" | "desktop") =>
    layOutTiles(tiles.map(({ id, size }) => ({ id, ...(tileSizes[size] ?? tileSizes.other)[screen] })), screen === "phone" ? 2 : 4);
  const phone = position("phone");
  const desktop = position("desktop");
  const area = ({ column, row, width, height }: TilePosition) => `${row + 1} / ${column + 1} / span ${height} / span ${width}`;

  // A screenshot of plain text says nothing at this size, so its title takes the place of the picture.
  const photo = (card: LibraryCard) => wordy.includes(card.id)
    ? <span className="word-card"><span className="word-title">{card.title}</span><span className="word-summary">{card.summary}</span></span>
    : <ScreenshotThumbnail url={thumbnails[card.imageId ?? ""]} title="" category={card.preset} hasSource={card.imageId !== null}
      onFocus={({ hasPhoto }) => {
        // Products are often shown on white, which looks like a page of text.
        if (!hasPhoto && card.preset !== "shopping") setWordy((ids) => ids.includes(card.id) ? ids : [...ids, card.id]);
      }} />;
  const snapshot = (card: LibraryCard, className = "") => (
    <span className={`snapshot ${className}`} data-tone={categoryTone(card.preset)}><span className="snapshot-photo">{photo(card)}</span></span>
  );

  function content(tile: Tile): ReactNode {
    if (tile.kind === "review") {
      return <>
        <span className="tile-heading">要你確認</span>
        <span className="tile-foot"><span className="tile-count">{tile.count}</span> 張</span>
        <span className="tile-go"><Icon name="next" /></span>
      </>;
    }
    if (tile.kind === "hero") {
      const left = countdown(tile.card, now);
      return <>
        <span className="hero-text">
          <span className="font-bold">{left ? left.days ? left.label : left.label.slice(0, 2) : "最近收藏"}</span>
          {left && <span className="hero-days">{left.days || "今"}<span>天</span></span>}
          <span className="hero-title">{tile.card.title}</span>
          {left && <span>{left.label.startsWith("截止") ? "到 " : ""}{left.until}</span>}
        </span>
        {snapshot(tile.card, "hero-snapshot")}
      </>;
    }
    const { category, cards } = tile;
    const price = category.preset_key === "shopping" && typeof cards[0].fields.price === "string" ? cards[0].fields.price.trim() : "";
    const heading = <span className="tile-heading"><Icon name={categoryTone(category.preset_key)} size={22} />
      <span className="truncate">{category.preset_key ? headings[categoryTone(category.preset_key)] : category.name}</span></span>;
    if (tile.size === "food") {
      return <>{heading}<span className="tile-note">{tile.total} 張</span>
        <span className="tile-pair">{cards.slice(0, 2).map((card) => <span key={card.id}>{snapshot(card)}</span>)}</span></>;
    }
    if (tile.size === "shopping") {
      return <>{heading}{price && price.length <= 10
        ? <span className="tile-price">{price}</span> : !wordy.includes(cards[0].id) && <span className="tile-note truncate">{cards[0].title}</span>}
        <span className="tile-single">{snapshot(cards[0])}</span></>;
    }
    return <>{heading}{tile.size === "travel" && !wordy.includes(cards[0].id) && <span className="tile-note truncate">{cards[0].title}</span>}
      <span className="tile-photo">{photo(cards[0])}</span></>;
  }

  return (
    <div className="home-board">
      {tiles.map((tile, index) => (
        <button key={tile.id} type="button" className="tile" data-kind={tile.kind}
          data-tone={tile.kind === "review" ? undefined : categoryTone(tile.kind === "hero" ? tile.card.preset : tile.category.preset_key)}
          style={{ "--phone": area(phone[index]), "--desktop": area(desktop[index]), "--delay": `${Math.min(index, 8) * 45}ms` } as CSSProperties}
          onClick={() => tile.kind === "review" ? onReview() : tile.kind === "hero" ? onOpen(tile.card.id) : onCategory(tile.category.id)}>
          {content(tile)}
        </button>
      ))}
    </div>
  );
}
