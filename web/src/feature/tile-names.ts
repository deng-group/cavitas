/** The tiles of the panel's home by name: the built-in ones here, the plain layers' (`layers`), and each feature's, which is its id. */
export const TILE_NAMES = ["cavities", "structure", "selection", "summary", "properties", "scene", "export", "settings"] as const;
export type TileName = (typeof TILE_NAMES)[number];

/** Refuse a list of tiles that names something no viewer has; a feature's id may come before the feature does. */
export function checkTiles(tiles: readonly string[] | undefined): void {
  for (const tile of tiles ?? []) {
    if (tile === "layers" || tile.includes(".") || (TILE_NAMES as readonly string[]).includes(tile)) continue;
    throw new Error(`cavitas: tiles: ${JSON.stringify(tile)} is not a tile; use a feature's id, layers, ${TILE_NAMES.join(", ")}`);
  }
}
