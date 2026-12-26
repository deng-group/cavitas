import { expect, it } from "vitest";
import { stitched, tileViewport, type Tile } from "../src/viewer/gl/tiles";

const painter = {};
const held = window as unknown as { document?: unknown };
held.document = { createElement: () => ({ width: 0, height: 0, getContext: () => painter }) };

const tilesOf = (across: number, down: number, tileSize: number): { size: number[]; tiles: Tile[] } => {
  const tiles: Tile[] = [];
  const picture = stitched(across, down, tileSize, (tile) => tiles.push(tile));
  return { size: [picture.width, picture.height], tiles };
};

it("covers a picture once with tiles of at most the size asked", () => {
  const { size, tiles } = tilesOf(4400, 3040, 2048);
  expect(size).toEqual([4400, 3040]);
  expect(tiles.map((tile) => [tile.left, tile.top, tile.width, tile.height])).toEqual([
    [0, 0, 2048, 2048], [2048, 0, 2048, 2048], [4096, 0, 304, 2048],
    [0, 2048, 2048, 992], [2048, 2048, 2048, 992], [4096, 2048, 304, 992],
  ]);
});

it("draws a picture that fits one tile in one tile", () => {
  expect(tilesOf(1800, 1240, 2048).tiles).toEqual([{ left: 0, top: 0, width: 1800, height: 1240 }]);
});

it("places every tile's viewport so one projection covers the whole picture", () => {
  for (const tile of tilesOf(4400, 3040, 2048).tiles) {
    const [x, y, width, height] = tileViewport(tile, 4400, 3040);
    expect([width, height]).toEqual([4400, 3040]);
    // The buffer's bottom-left pixel is the tile's own: `left` from the picture's left, and its foot from the picture's foot.
    expect(x + tile.left).toBe(0);
    expect(y + 3040 - tile.top - tile.height).toBe(0);
  }
});
