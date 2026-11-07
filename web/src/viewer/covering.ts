import type { SceneDocument, Settings, SitePoints, Vec3 } from "../types";
import { blockFloats } from "../document/codec";
import { sitesOf } from "../document/sites";
import { drawStyleFor } from "../lib/draw-style";
import { atomRadius, groupOpacity, type DrawnGroup, type Entry } from "./drawn";

/**
 * What stands in front of a target on the canvas (`spec/figure/covering.md`): every drawn atom, stick, shape and
 * cavity marker found pixel by pixel along the camera's rays, and the ones nearer than the target where they overlap
 * it. `cavitas/studio/covers.py` is the same arithmetic in Python; the two are held equal by `tests/test_covering.py`.
 */

/** How much nearer than the target, Å, an object must stand at a pixel to cover it there. */
export const NEARER = 1e-3;

/** The camera as the rays need it: canvas CSS pixels, and the half extents (orthographic, Å) or half tangents (perspective). */
export interface CoverCamera {
  ortho: boolean;
  width: number;
  height: number;
  halfWidth: number;
  halfHeight: number;
}

export type Solid =
  | { form: "ball"; at: Vec3; radius: number }
  | { form: "rod"; from: Vec3; to: Vec3; radius: number }
  | { form: "mesh"; corners: Float64Array };

/** One drawn object in camera space, what it is, and whether it is part of the target. */
export interface CoverObject {
  solid: Solid;
  target: boolean;
  identity: Record<string, unknown>;
}

export interface Covered {
  index: number;
  pixels: number;
  frontPixels: number;
  inFront: number;
}

type Box = { left: number; top: number; right: number; bottom: number };

function rayAt(camera: CoverCamera, column: number, row: number, origin: number[], direction: number[]): void {
  const x = (2 * (column + 0.5)) / camera.width - 1;
  const y = 1 - (2 * (row + 0.5)) / camera.height;
  if (camera.ortho) {
    origin[0] = x * camera.halfWidth; origin[1] = y * camera.halfHeight; origin[2] = 0;
    direction[0] = 0; direction[1] = 0; direction[2] = -1;
  } else {
    origin[0] = 0; origin[1] = 0; origin[2] = 0;
    direction[0] = x * camera.halfWidth; direction[1] = y * camera.halfHeight; direction[2] = -1;
  }
}

/** Depth along the camera's axis of the nearest surface of `solid` on the ray, or Infinity. */
function sphereDepth(o: number[], d: number[], at: Vec3, radius: number): number {
  const ox = o[0] - at[0], oy = o[1] - at[1], oz = o[2] - at[2];
  const a = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
  const b = ox * d[0] + oy * d[1] + oz * d[2];
  const c = ox * ox + oy * oy + oz * oz - radius * radius;
  const h = b * b - a * c;
  if (h < 0) return Infinity;
  const t = (-b - Math.sqrt(h)) / a;
  return t > 0 ? -(o[2] + t * d[2]) : Infinity;
}

function rodDepth(o: number[], d: number[], from: Vec3, to: Vec3, radius: number): number {
  const length = Math.hypot(d[0], d[1], d[2]);
  const rx = d[0] / length, ry = d[1] / length, rz = d[2] / length;
  const bx = to[0] - from[0], by = to[1] - from[1], bz = to[2] - from[2];
  const ax = o[0] - from[0], ay = o[1] - from[1], az = o[2] - from[2];
  const baba = bx * bx + by * by + bz * bz;
  const bard = bx * rx + by * ry + bz * rz;
  const baoa = bx * ax + by * ay + bz * az;
  const rdoa = rx * ax + ry * ay + rz * az;
  const oaoa = ax * ax + ay * ay + az * az;
  const a = baba - bard * bard;
  let t = Infinity;
  if (a > 1e-12 * baba) {
    const b = baba * rdoa - baoa * bard;
    const c = baba * oaoa - baoa * baoa - radius * radius * baba;
    const h = b * b - a * c;
    if (h < 0) return Infinity;
    const body = (-b - Math.sqrt(h)) / a;
    const along = baoa + body * bard;
    if (along > 0 && along < baba && body > 0) t = body;
  }
  if (t === Infinity) {
    for (const end of [from, to]) {
      const ex = o[0] - end[0], ey = o[1] - end[1], ez = o[2] - end[2];
      const b = rx * ex + ry * ey + rz * ez;
      const h = b * b - (ex * ex + ey * ey + ez * ez - radius * radius);
      if (h < 0) continue;
      const cap = -b - Math.sqrt(h);
      if (cap > 0 && cap < t) t = cap;
    }
  }
  return t === Infinity ? Infinity : -(o[2] + t * rz);
}

function triangleDepth(o: number[], d: number[], corners: Float64Array, at: number): number {
  const v0x = corners[at], v0y = corners[at + 1], v0z = corners[at + 2];
  const e1x = corners[at + 3] - v0x, e1y = corners[at + 4] - v0y, e1z = corners[at + 5] - v0z;
  const e2x = corners[at + 6] - v0x, e2y = corners[at + 7] - v0y, e2z = corners[at + 8] - v0z;
  const px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x;
  const det = e1x * px + e1y * py + e1z * pz;
  if (Math.abs(det) < 1e-12) return Infinity;
  const inverse = 1 / det;
  const tx = o[0] - v0x, ty = o[1] - v0y, tz = o[2] - v0z;
  const u = (tx * px + ty * py + tz * pz) * inverse;
  if (u < 0 || u > 1) return Infinity;
  const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
  const v = (d[0] * qx + d[1] * qy + d[2] * qz) * inverse;
  if (v < 0 || u + v > 1) return Infinity;
  const t = (e2x * qx + e2y * qy + e2z * qz) * inverse;
  return t > 0 ? -(o[2] + t * d[2]) : Infinity;
}

/** The canvas pixels a camera-space box could reach, or null where it stands at or behind a perspective camera. */
function boxOf(camera: CoverCamera, low: Vec3, high: Vec3): Box | null {
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
  for (let corner = 0; corner < 8; corner += 1) {
    const x = corner & 1 ? high[0] : low[0];
    const y = corner & 2 ? high[1] : low[1];
    const z = corner & 4 ? high[2] : low[2];
    let nx: number, ny: number;
    if (camera.ortho) {
      nx = x / camera.halfWidth;
      ny = y / camera.halfHeight;
    } else {
      if (z >= -1e-6) return null;
      nx = x / (-z * camera.halfWidth);
      ny = y / (-z * camera.halfHeight);
    }
    const column = ((nx + 1) / 2) * camera.width;
    const row = ((1 - ny) / 2) * camera.height;
    left = Math.min(left, column); right = Math.max(right, column);
    top = Math.min(top, row); bottom = Math.max(bottom, row);
  }
  return { left: Math.floor(left) - 1, right: Math.ceil(right) + 1, top: Math.floor(top) - 1, bottom: Math.ceil(bottom) + 1 };
}

function boundsOf(solid: Solid): [Vec3, Vec3][] {
  if (solid.form === "ball") {
    const { at, radius } = solid;
    return [[[at[0] - radius, at[1] - radius, at[2] - radius], [at[0] + radius, at[1] + radius, at[2] + radius]]];
  }
  if (solid.form === "rod") {
    const { from, to, radius } = solid;
    const low = [0, 1, 2].map((axis) => Math.min(from[axis], to[axis]) - radius) as Vec3;
    const high = [0, 1, 2].map((axis) => Math.max(from[axis], to[axis]) + radius) as Vec3;
    return [[low, high]];
  }
  const boxes: [Vec3, Vec3][] = [];
  const { corners } = solid;
  for (let at = 0; at < corners.length; at += 9) {
    const low = [0, 1, 2].map((axis) => Math.min(corners[at + axis], corners[at + 3 + axis], corners[at + 6 + axis])) as Vec3;
    const high = [0, 1, 2].map((axis) => Math.max(corners[at + axis], corners[at + 3 + axis], corners[at + 6 + axis])) as Vec3;
    boxes.push([low, high]);
  }
  return boxes;
}

/**
 * Each object's depth over the pixels of `region` it meets, as pixel index and depth pairs. A mesh is the nearest of
 * its triangles at every pixel.
 */
function footprint(camera: CoverCamera, solid: Solid, region: Box): { pixels: number[]; depths: number[] } {
  const across = region.right - region.left;
  const found = new Map<number, number>();
  const origin = [0, 0, 0], direction = [0, 0, 0];
  const boxes = boundsOf(solid);
  for (let piece = 0; piece < boxes.length; piece += 1) {
    const box = boxOf(camera, boxes[piece][0], boxes[piece][1]);
    if (!box) continue;
    const left = Math.max(box.left, region.left), right = Math.min(box.right, region.right);
    const top = Math.max(box.top, region.top), bottom = Math.min(box.bottom, region.bottom);
    for (let row = top; row < bottom; row += 1) {
      for (let column = left; column < right; column += 1) {
        rayAt(camera, column, row, origin, direction);
        const depth = solid.form === "ball" ? sphereDepth(origin, direction, solid.at, solid.radius)
          : solid.form === "rod" ? rodDepth(origin, direction, solid.from, solid.to, solid.radius)
          : triangleDepth(origin, direction, solid.corners, 9 * piece);
        if (depth === Infinity) continue;
        const pixel = (row - region.top) * across + (column - region.left);
        const held = found.get(pixel);
        if (held === undefined || depth < held) found.set(pixel, depth);
      }
    }
  }
  return { pixels: [...found.keys()], depths: [...found.values()] };
}

/**
 * Measure which objects cover the target: its footprint (grown by `margin` CSS px), and for every other object the
 * footprint pixels where it stands nearer than the target by more than `NEARER`.
 */
export function measureCovering(objects: readonly CoverObject[], camera: CoverCamera, margin: number): { targetPixels: number; covered: Covered[] } {
  const grow = Math.max(0, margin);
  let reach: Box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  for (const object of objects) {
    if (!object.target) continue;
    for (const [low, high] of boundsOf(object.solid)) {
      const box = boxOf(camera, low, high);
      if (!box) continue;
      reach = { left: Math.min(reach.left, box.left), top: Math.min(reach.top, box.top), right: Math.max(reach.right, box.right), bottom: Math.max(reach.bottom, box.bottom) };
    }
  }
  const step = Math.ceil(grow) + 1;
  const region: Box = {
    left: Math.max(0, reach.left - step), top: Math.max(0, reach.top - step),
    right: Math.min(camera.width, reach.right + step), bottom: Math.min(camera.height, reach.bottom + step),
  };
  if (!(region.right > region.left && region.bottom > region.top)) return { targetPixels: 0, covered: [] };
  const across = region.right - region.left, down = region.bottom - region.top;
  const target = new Float64Array(across * down).fill(Infinity);
  // Where a target object stands, the nearest depth it reaches anywhere: what the margin's ring is measured against.
  const fronts = new Float64Array(across * down).fill(Infinity);
  const nearest = new Float64Array(across * down).fill(Infinity);
  const prints = objects.map((object) => footprint(camera, object.solid, region));
  prints.forEach(({ pixels, depths }, index) => {
    let front = Infinity;
    for (const depth of depths) front = Math.min(front, depth);
    for (let at = 0; at < pixels.length; at += 1) {
      if (objects[index].target && depths[at] < target[pixels[at]]) target[pixels[at]] = depths[at];
      if (objects[index].target && front < fronts[pixels[at]]) fronts[pixels[at]] = front;
      if (depths[at] < nearest[pixels[at]]) nearest[pixels[at]] = depths[at];
    }
  });
  const grown = target.slice();
  if (grow > 0) {
    const offsets: [number, number][] = [];
    const whole = Math.floor(grow);
    for (let dy = -whole; dy <= whole; dy += 1) for (let dx = -whole; dx <= whole; dx += 1) if (dx * dx + dy * dy <= grow * grow) offsets.push([dx, dy]);
    for (let row = 0; row < down; row += 1) {
      for (let column = 0; column < across; column += 1) {
        const pixel = row * across + column;
        if (target[pixel] !== Infinity) continue;
        let least = Infinity;
        for (const [dx, dy] of offsets) {
          const x = column + dx, y = row + dy;
          if (x < 0 || y < 0 || x >= across || y >= down) continue;
          least = Math.min(least, fronts[y * across + x]);
        }
        grown[pixel] = least;
      }
    }
  }
  let targetPixels = 0;
  for (const depth of grown) if (depth !== Infinity) targetPixels += 1;
  const covered: Covered[] = [];
  prints.forEach(({ pixels, depths }, index) => {
    if (objects[index].target) return;
    let count = 0, front = 0, ahead = 0;
    for (let at = 0; at < pixels.length; at += 1) {
      const behind = grown[pixels[at]];
      if (behind === Infinity || !(depths[at] < behind - NEARER)) continue;
      count += 1;
      if (depths[at] <= nearest[pixels[at]]) front += 1;
      ahead = Math.max(ahead, behind - depths[at]);
    }
    if (count) covered.push({ index, pixels: count, frontPixels: front, inFront: ahead });
  });
  return { targetPixels, covered };
}

/** What a caller names as the target: atoms, a part, shapes or cavity markers, alone or in a list. */
export type TargetItem =
  | number
  | { site?: number; image?: number[]; sites?: number[]; part?: string; shape?: ShapeName | ShapeName[]; shapes?: ShapeName[]; cavity?: string };
type ShapeName = number | string;

/** The camera, the scene as drawn, and the camera-space map, from which the objects are read. */
export interface CoverScene {
  document: SceneDocument;
  settings: Settings;
  groups: readonly DrawnGroup[];
  positions: SitePoints;
  inCamera(point: Vec3): Vec3;
  markers: readonly { label: string; center: Vec3; radius: number; opacity: number }[];
}

const imageKey = (site: number, image: readonly number[]) => `${site}|${image.join(",")}`;
const round = (value: number) => Math.round(value * 1e4) / 1e4 + 0;

function copyOf(entry: Entry): string {
  return entry.central ? "box" : entry.completion ? "context" : "repeat";
}

/** The copy of a site a bare index names: its copy in the lattice box, else the first drawn copy by image. */
function homeCopies(groups: readonly DrawnGroup[]): Map<number, number[]> {
  const best = new Map<number, { rank: number; image: number[] }>();
  for (const group of groups) {
    for (const entry of group.entries) {
      const image = entry.image ? [...entry.image] : [0, 0, 0];
      const rank = entry.central ? 0 : entry.completion ? 2 : 1;
      const held = best.get(entry.site);
      const sooner = !held || rank < held.rank || (rank === held.rank && image.join(",") < held.image.join(","));
      if (sooner) best.set(entry.site, { rank, image });
    }
  }
  return new Map([...best].map(([site, { image }]) => [site, image]));
}

/** Every object drawn, in camera space, with the target's marked; refused by name where the target names nothing drawn. */
export function coverObjects(scene: CoverScene, target: TargetItem | readonly TargetItem[]): CoverObject[] {
  const { document, settings, positions, inCamera } = scene;
  const groups = scene.groups.filter((group) => !group.around && group.fade !== "out");
  const sites = sitesOf(document);
  const drawnImages = new Set<string>();
  for (const group of groups) for (const entry of group.entries) drawnImages.add(imageKey(entry.site, entry.image ?? [0, 0, 0]));
  const homes = homeCopies(groups);
  const atoms = new Set<string>();
  const shapes = new Set<number>();
  const cavities = new Set<string>();
  const shapeList = document.shapes ?? [];
  const items = Array.isArray(target) ? target : [target];
  if (!items.length) throw new Error("a covering target names something: a site, {part}, {shape} or {cavity}");
  const addSite = (site: unknown, image?: unknown) => {
    if (!Number.isInteger(site) || (site as number) < 0 || (site as number) >= sites.length) {
      throw new Error(`site ${String(site)} is not one of this scene's ${sites.length} sites (0 to ${sites.length - 1})`);
    }
    const index = site as number;
    if (image !== undefined) {
      if (!Array.isArray(image) || image.length !== 3) throw new Error(`site ${index}'s image is three integers, such as [0, 0, 1]`);
      const key = imageKey(index, image as number[]);
      if (!drawnImages.has(key)) throw new Error(`site ${index} is not drawn in image [${(image as number[]).join(", ")}]`);
      atoms.add(key);
      return;
    }
    const home = homes.get(index);
    if (!home) throw new Error(`site ${index} is not drawn in this view`);
    atoms.add(imageKey(index, home));
  };
  const addShape = (name: unknown) => {
    if (name === "all") {
      shapeList.forEach((_, index) => shapes.add(index));
      return;
    }
    if (typeof name === "number") {
      if (!Number.isInteger(name) || name < 0 || name >= shapeList.length) throw new Error(`shape ${name} is not one of this scene's ${shapeList.length} shapes`);
      shapes.add(name);
      return;
    }
    const named = shapeList.flatMap((shape, index) => (shape.label === name ? [index] : []));
    if (!named.length) throw new Error(`no shape carries the label ${JSON.stringify(name)}`);
    for (const index of named) shapes.add(index);
  };
  for (const item of items) {
    if (typeof item === "number") {
      addSite(item);
      continue;
    }
    if (!item || typeof item !== "object") throw new Error(`a covering target is a site, {site}, {sites}, {part}, {shape}, {shapes} or {cavity}; not ${JSON.stringify(item)}`);
    const known = ["site", "image", "sites", "part", "shape", "shapes", "cavity"];
    const stray = Object.keys(item).filter((key) => !known.includes(key));
    if (stray.length) throw new Error(`a covering target takes ${known.join(", ")}; not ${stray.join(", ")}`);
    if (item.site !== undefined) addSite(item.site, item.image);
    else if (item.image !== undefined) throw new Error("image names the copy of one site: give it with site");
    for (const site of item.sites ?? []) addSite(site);
    if (item.part !== undefined) {
      const part = (document.parts ?? []).find((one) => one.name === item.part);
      if (!part) throw new Error(`no part is called ${JSON.stringify(item.part)}`);
      for (const site of part.sites) addSite(site);
    }
    if (item.shape !== undefined) for (const name of Array.isArray(item.shape) ? item.shape : [item.shape]) addShape(name);
    for (const name of item.shapes ?? []) addShape(name);
    if (item.cavity !== undefined) {
      if (!scene.markers.some((marker) => marker.label === item.cavity)) throw new Error(`no cavity marker labelled ${JSON.stringify(item.cavity)} is drawn`);
      cavities.add(item.cavity);
    }
  }

  const objects: CoverObject[] = [];
  const at = (entry: Entry): Vec3 | null => {
    const point = positions.at(entry.site);
    return point ? inCamera([point[0] + entry.offset[0], point[1] + entry.offset[1], point[2] + entry.offset[2]]) : null;
  };
  for (const group of groups) {
    const style = drawStyleFor(settings, document, group);
    const opacity = round(groupOpacity(settings, document, group));
    for (const entry of group.entries) {
      const radius = atomRadius(sites.symbol(entry.site), style.radii, style.scale, style.stick);
      const where = at(entry);
      if (!where || !(radius > 0)) continue;
      const image = entry.image ? [...entry.image] : [0, 0, 0];
      objects.push({
        solid: { form: "ball", at: where, radius },
        target: atoms.has(imageKey(entry.site, image)),
        identity: { kind: "atom", site: entry.site, image, element: sites.symbol(entry.site), part: group.part ?? null, copy: copyOf(entry), opacity },
      });
    }
    if (!(style.stick > 0)) continue;
    for (const stick of group.sticks) {
      const start = group.entries[stick.first];
      const end = stick.endEntry ?? group.entries[stick.second];
      const from = start && at(start), to = end && at(end);
      if (!from || !to) continue;
      const pair = [
        { site: start.site, image: start.image ? [...start.image] : [0, 0, 0] },
        { site: end.site, image: end.image ? [...end.image] : [0, 0, 0] },
      ].sort((a, b) => a.site - b.site || a.image[0] - b.image[0] || a.image[1] - b.image[1] || a.image[2] - b.image[2]);
      const ends = pair.map((one) => atoms.has(imageKey(one.site, one.image)));
      objects.push({
        solid: { form: "rod", from, to, radius: style.stick },
        target: ends[0] && ends[1],
        identity: {
          kind: "bond", sites: pair.map((one) => one.site), images: pair.map((one) => one.image),
          elements: pair.map((one) => sites.symbol(one.site)), attached: ends[0] || ends[1], opacity,
        },
      });
    }
  }
  shapeList.forEach((shape, index) => {
    const world = blockFloats(shape.positions);
    const corners = new Float64Array(world.length);
    for (let point = 0; point < world.length; point += 3) corners.set(inCamera([world[point], world[point + 1], world[point + 2]]), point);
    objects.push({
      solid: { form: "mesh", corners },
      target: shapes.has(index),
      identity: { kind: "shape", shape: index, label: shape.label ?? null, text: shape.text ?? null, opacity: round(shape.opacity) },
    });
  });
  for (const marker of scene.markers) {
    objects.push({
      solid: { form: "ball", at: inCamera(marker.center), radius: marker.radius },
      target: cavities.has(marker.label),
      identity: { kind: "cavity", label: marker.label, opacity: round(marker.opacity) },
    });
  }
  if (!objects.some((object) => object.target)) throw new Error("the covering target names nothing drawn in this view");
  return objects;
}

/** One object's name as text, which orders equal coverers the same way in Python and here. */
function identityKey(identity: Record<string, unknown>): string {
  const flat = (value: unknown) => (Array.isArray(value) ? value.flat().join(",") : String(value));
  if (identity.kind === "atom") return `atom ${flat(identity.site)} ${flat(identity.image)}`;
  if (identity.kind === "bond") return `bond ${flat(identity.sites)} ${flat(identity.images)}`;
  if (identity.kind === "shape") return `shape ${flat(identity.shape)}`;
  return `cavity ${flat(identity.label)}`;
}

/** The result `view.covering`, `cavitas.covering` and `window.cavitas.covering` all give (`spec/figure/covering.md`). */
export function coveringReport(objects: readonly CoverObject[], camera: CoverCamera, margin: number): Record<string, unknown> {
  const { targetPixels, covered } = measureCovering(objects, camera, margin);
  const named = (index: number) => identityKey(objects[index].identity);
  const ordered = [...covered].sort((a, b) => b.pixels - a.pixels || b.frontPixels - a.frontPixels || (named(a.index) < named(b.index) ? -1 : named(a.index) > named(b.index) ? 1 : 0));
  const covering: Record<string, unknown>[] = ordered.map(({ index, pixels, frontPixels, inFront }) => ({
    ...objects[index].identity,
    pixels,
    fraction: targetPixels ? round(pixels / targetPixels) : 0,
    front_pixels: frontPixels,
    in_front: round(inFront),
  }));
  const sites: number[] = [];
  for (const entry of covering) if (entry.kind === "atom" && !sites.includes(entry.site as number)) sites.push(entry.site as number);
  return {
    target: {
      pixels: targetPixels,
      objects: objects.filter((object) => object.target).map((object) => object.identity)
        .sort((a, b) => (identityKey(a) < identityKey(b) ? -1 : identityKey(a) > identityKey(b) ? 1 : 0)),
    },
    covering,
    sites,
    size: [camera.width, camera.height],
    projection: camera.ortho ? "orthographic" : "perspective",
    margin_px: round(margin),
  };
}

/** `margin` CSS px plus `marginAngstrom` Å turned into CSS px at the middle of the target's objects. */
export function marginPixels(objects: readonly CoverObject[], camera: CoverCamera, margin = 0, marginAngstrom = 0): number {
  if (!(marginAngstrom > 0)) return Math.max(0, margin);
  let depth = 0, count = 0;
  for (const { solid, target } of objects) {
    if (!target) continue;
    if (solid.form === "ball") depth += -solid.at[2];
    else if (solid.form === "rod") depth += -(solid.from[2] + solid.to[2]) / 2;
    else {
      let sum = 0;
      for (let at = 2; at < solid.corners.length; at += 3) sum += -solid.corners[at];
      depth += solid.corners.length ? sum / (solid.corners.length / 3) : 0;
    }
    count += 1;
  }
  const perPixel = camera.ortho ? (2 * camera.halfHeight) / camera.height : ((depth / Math.max(count, 1)) * 2 * camera.halfHeight) / camera.height;
  return Math.max(0, margin) + marginAngstrom / perPixel;
}
