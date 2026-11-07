/** Shared by production dispatch/visitation and the independent GPU coverage check. */
export const TILE_WORK = /* wgsl */ `
override TILES_PER_GROUP: u32 = 1u;
fn tileDispatch(tiles: u32) -> vec3u {
  if (TILES_PER_GROUP == 1u) { return vec3u(min(tiles, 65535u), (tiles + 65534u) / 65535u, 1u); }
  let groups = (tiles + TILES_PER_GROUP - 1u) / TILES_PER_GROUP;
  // A near-square grid avoids padding a sparse batch to another full 65535-wide row.
  let x = max(1u, u32(ceil(sqrt(f32(groups)))));
  return vec3u(x, (groups + x - 1u) / x, 1u);
}
fn tileWork(wg: vec3u, groups: vec3u, lane: u32) -> vec3u {
  if (TILES_PER_GROUP == 1u) { return vec3u(wg.x + wg.y * groups.x, lane, 64u); }
  let width = 64u / TILES_PER_GROUP;
  return vec3u((wg.x + wg.y * groups.x) * TILES_PER_GROUP + lane / width, lane % width, width);
}
`;
