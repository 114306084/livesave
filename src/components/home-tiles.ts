import type { TileSize } from "./tile-layout";

type Size = Omit<TileSize, "id">;

/** Preferred size of each tile, in the order the tiles are placed. */
export const tileSizes: Record<string, { phone: Size; desktop: Size }> = {
  hero: { phone: { width: 2, height: 2 }, desktop: { width: 2, height: 2 } },
  travel: { phone: { width: 1, height: 3 }, desktop: { width: 1, height: 2 } },
  shopping: { phone: { width: 1, height: 2 }, desktop: { width: 1, height: 2 } },
  review: { phone: { width: 1, height: 1 }, desktop: { width: 1, height: 1 } },
  food: { phone: { width: 2, height: 2 }, desktop: { width: 2, height: 2 } },
  event: { phone: { width: 1, height: 2 }, desktop: { width: 1, height: 1 } },
  lodging: { phone: { width: 1, height: 2 }, desktop: { width: 1, height: 1 } },
  class_notes: { phone: { width: 1, height: 2 }, desktop: { width: 1, height: 1 } },
  other: { phone: { width: 1, height: 2 }, desktop: { width: 1, height: 1 } },
};
