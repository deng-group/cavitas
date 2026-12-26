/**
 * A points scene's atoms read on the page, from its columns: each point where it is drawn, for a click to pick
 * (`pickAtom`'s rule: the front-most sphere under the pointer, else the nearest centre within reach) and for the
 * camera to turn about. Nothing is kept: every call walks the columns.
 */
import type { CellIndex, SitePoints, Vec3 } from "../../types";
import type { PickedAtom } from "../../state/picked";
import { cellOffset } from "../../lib/math";
import type { Viewer } from "../gl/viewer";
import { canvasBox, frustum, normalisedPointer, toCamera } from "../pivot";
import type { PointsShown } from "./scene";

/** Each point the scene draws, as its site and where it stands; the point handed over is the caller's only for the call. */
export function forEachPoint({ source, plane }: Pick<PointsShown, "source" | "plane">, visit: (point: Vec3, site: number, at: number) => void,
  frame?: SitePoints): void {
  const point: Vec3 = [0, 0, 0];
  const kept = () => !plane || point[0] * plane.normal[0] + point[1] * plane.normal[1] + point[2] * plane.normal[2] - plane.offset <= 1e-9;
  const moved = new Map<number, number>();
  source.moved.sites.forEach((site, at) => moved.set(site, at));
  const { positions } = source;
  // A played run's sites stand where the frame on screen puts them.
  const played = source.motion && frame ? frame : null;
  for (let site = 0; site < source.sites; site += 1) {
    const now = played?.at(site);
    if (now) {
      point[0] = now[0];
      point[1] = now[1];
      point[2] = now[2];
      if (kept()) visit(point, site, site);
      continue;
    }
    const shifted = moved.get(site);
    const from = shifted === undefined ? positions : source.moved.places;
    const at = 3 * (shifted ?? site);
    point[0] = from[at];
    point[1] = from[at + 1];
    point[2] = from[at + 2];
    if (kept()) visit(point, site, site);
  }
  for (let extra = 0; extra < source.extra.sites.length; extra += 1) {
    point[0] = source.extra.places[3 * extra];
    point[1] = source.extra.places[3 * extra + 1];
    point[2] = source.extra.places[3 * extra + 2];
    if (kept()) visit(point, source.extra.sites[extra], source.sites + extra);
  }
}

/** How many times its own size a layer's values draw each atom, 0 for one they hide, and the most that is for any. */
export interface DrawnSizes { of(site: number): number; readonly largest: number }

/** The atom a click at (`clientX`, `clientY`) picks, or null: `pickAtom` over the points (`viewer/pick.ts`), at the size it is drawn. */
export function pickPoint(shown: PointsShown, viewer: Viewer, canvas: HTMLCanvasElement, clientX: number, clientY: number,
  reachPixels: number, frame?: SitePoints, sizes?: DrawnSizes): PickedAtom | null {
  const view = viewer.getView();
  const box = canvasBox(canvas);
  const pointer = normalisedPointer(canvas, clientX, clientY);
  const { halfWidth, halfHeight } = frustum(viewer, box.aspect, view[3]);
  if (!(halfHeight > 0)) return null;
  const reach = reachPixels * ((2 * halfHeight) / box.height);
  const wanted = { x: pointer.x * halfWidth, y: pointer.y * halfHeight };
  const depth = viewer.camera.standoff;
  const ortho = viewer.camera.ortho;
  const radii = shown.looks.elements.map((element) => element.radius);
  const symbolOf = shown.source.symbolOf;
  let inside = -1, insideDepth = -Infinity, insideSite = -1;
  let near = -1, nearScore = reach * reach, nearDepth = -Infinity, nearSite = -1;
  const places = new Map<number, Vec3>();
  forEachPoint(shown, (point, site, at) => {
    const camera = toCamera(view, point);
    const scale = ortho ? 1 : depth / (depth - camera[2]);
    if (!(scale > 0)) return;
    const dx = camera[0] * scale - wanted.x;
    const dy = camera[1] * scale - wanted.y;
    const score = dx * dx + dy * dy;
    const own = radii[symbolOf[site]] * scale;
    if (sizes && score > Math.max(nearScore, (own * sizes.largest) ** 2)) return;
    const radius = own * (sizes ? sizes.of(site) : 1);
    if (!(radius > 0)) return;
    if (score <= radius * radius && camera[2] > insideDepth) {
      inside = at;
      insideDepth = camera[2];
      insideSite = site;
      places.set(at, [point[0], point[1], point[2]]);
    }
    if (score < nearScore || (score === nearScore && camera[2] > nearDepth)) {
      near = at;
      nearScore = score;
      nearDepth = camera[2];
      nearSite = site;
      places.set(at, [point[0], point[1], point[2]]);
    }
  }, frame);
  const at = inside >= 0 ? inside : near;
  if (at < 0) return null;
  const site = inside >= 0 ? insideSite : nearSite;
  const place = places.get(at)!;
  const own = shown.source.positions;
  const shift = [place[0] - own[3 * site], place[1] - own[3 * site + 1], place[2] - own[3 * site + 2]];
  const { inverse, matrix } = shown.source.document.lattice;
  const image = [0, 1, 2].map((column) =>
    Math.round(shift[0] * inverse[0][column] + shift[1] * inverse[1][column] + shift[2] * inverse[2][column]) || 0) as CellIndex;
  return { site, image, offset: cellOffset(matrix, image as unknown as Vec3) };
}
