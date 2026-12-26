/** What a click or a hover is on: the atom or the layer's piece drawn there, by drawing their numbers into that pixel. */
import { siteValues, type SiteValue } from "../engine/layers/atom-paint";
import { layersFor } from "../state/layers";
import { useScene } from "../state/store";
import type { Runtime } from "../state/runtime";
import { currentViewerHandle, type ViewerHandle } from "./handle";
import { playheadTime } from "./playback";
import type { Vec3 } from "../types";
import { pointSeen, unpackedImage } from "./gl/number-pass";
import type { Viewer } from "./gl/viewer";
import { canvasBox } from "./pivot";

export type Hit =
  /** The copy of the site that was hit: its position in the frame and `image` cells more is where it is drawn, `radius` Å large. `values` is what the layers give the atom where the playhead is, in full. */
  | { kind: "atom"; site: number; image: [number, number, number]; point: [number, number, number]; radius: number; values?: SiteValue[] }
  /** `shape` is the id of the shape in its layer, which one that `api.shapes` made has from its kind: `tube`, `spheres`, ... A level surface is one piece, number 0; an atom or a piece seen through one is hit before it. */
  | { kind: "piece"; layer: string; shape: string; number: number; point: [number, number, number] };

/** What is drawn under a point of the canvas, in CSS pixels from its top left; null over nothing. */
export async function hitAt(runtime: Runtime, x: number, y: number): Promise<Hit | null> {
  const handle = currentViewerHandle(runtime);
  if (!handle) return null;
  const { viewer } = handle, atom = handle.pointsAtom(x, y), sight = sightAt(viewer, x, y), surface = handle.surfaceAt(sight.at(0), sight.ray);
  const drawn = await solidAt(runtime, handle, x, y, atom, sight);
  // What is seen through a surface is what is pointed at; a solid one hides it.
  if (surface && (!drawn || !surface.seeThrough && surface.away < sight.along(drawn.point))) return { kind: "piece", layer: surface.layer, shape: surface.shape, number: 0, point: sight.at(surface.away) };
  return drawn;
}

async function solidAt(runtime: Runtime, { viewer }: ViewerHandle, x: number, y: number, atom: ReturnType<ViewerHandle["pointsAtom"]>, sight: ReturnType<typeof sightAt>): Promise<Hit | null> {
  const found = await viewer.numberAt(x, y, useScene.of(runtime).getState().document.lattice);
  // A points scene's atoms are drawn by a pass of their own, which has no numbers: the one under the pointer is found where it stands.
  if (atom) {
    const { site, image, centre, radius } = atom, away = sight.until(centre, radius);
    if (!found || away < sight.along(found.point)) return atomHit(runtime, site, image, sight.at(away));
  }
  if (!found) return null;
  const { shape } = found.mesh.userData as { shape?: { layer: string; shape: string } };
  return shape ? { kind: "piece", ...shape, number: found.number, point: found.point } : atomHit(runtime, found.number, unpackedImage(found.image), found.point);
}

function atomHit(runtime: Runtime, site: number, image: Vec3, point: Vec3): Hit {
  const values = siteValues(layersFor(runtime), playheadTime(runtime), site);
  return { kind: "atom", site, image, point, radius: currentViewerHandle(runtime)?.radiusOf(site) ?? 0, ...(values.length ? { values } : {}) };
}

/** The line of sight through a point of the canvas, in the scene's own space. */
function sightAt(viewer: Viewer, x: number, y: number) {
  const { width, height } = canvasBox(viewer.getCanvas()), seen = pointSeen(viewer.three, viewer.subject, 2 * x / width - 1, 1 - 2 * y / height);
  const from = seen(0), towards = seen(-1).map((value, axis) => value - from[axis]), long = Math.hypot(...towards), ray = towards.map((value) => value / long);
  const along = (point: readonly number[]) => point.reduce((sum, value, axis) => sum + (value - from[axis]) * ray[axis], 0);
  const at = (away: number) => from.map((value, axis) => value + away * ray[axis]) as Vec3;
  return {
    along, at, ray,
    /** How far along it a ball is met. */
    until(centre: Vec3, radius: number): number {
      const middle = along(centre), aside = Math.hypot(...at(middle).map((value, axis) => value - centre[axis]));
      return middle - Math.sqrt(Math.max(0, radius * radius - aside * aside));
    },
  };
}
