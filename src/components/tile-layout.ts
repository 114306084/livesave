export type TileSize = { id: string; width: number; height: number };
export type TilePosition = { id: string; column: number; row: number; width: number; height: number };

/** Places tiles in order, then stretches them over what is left so the board has no empty cells. */
export function layOutTiles(tiles: TileSize[], columns: number): TilePosition[] {
  const placed: TilePosition[] = [];
  const free = (column: number, row: number, width: number, height: number, ignore?: TilePosition) =>
    column >= 0 && column + width <= columns && !placed.some((tile) => tile !== ignore &&
      column < tile.column + tile.width && tile.column < column + width && row < tile.row + tile.height && tile.row < row + height);

  for (const { id, width, height } of tiles) {
    let cell = 0;
    while (!free(cell % columns, Math.floor(cell / columns), width, height)) cell += 1;
    placed.push({ id, column: cell % columns, row: Math.floor(cell / columns), width, height });
  }

  const rows = Math.max(0, ...placed.map(({ row, height }) => row + height));
  for (let stretched = true; stretched;) {
    stretched = false;
    for (const tile of placed) {
      const { column, row, width, height } = tile;
      if (row + height < rows && free(column, row + height, width, 1)) tile.height += 1;
      else if (free(column + width, row, 1, height)) tile.width += 1;
      else if (free(column - 1, row, 1, height)) { tile.column -= 1; tile.width += 1; }
      else if (row > 0 && free(column, row - 1, width, 1)) { tile.row -= 1; tile.height += 1; }
      else continue;
      stretched = true;
    }
  }
  return placed;
}
