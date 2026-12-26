import { footprintOf } from "../gl/instances";
import { drawnSize, type FrameView, type Item } from "./drawer-context";
import { htmlBoot } from "../../state/html-boot";

/** `window.__CAVITAS_CULL__ = "always"`, read once at boot, culls every frame whatever it saves: for a check of the pictures. */
const ALWAYS = htmlBoot("__CAVITAS_CULL__") === "always";

/**
 * Whether leaving buried atoms and sticks out of a frame is worth what finding them costs (`spec/rendering/webgpu.md`, "Culled or whole").
 *
 * Both draw the same picture. Culling has a price paid before anything is saved: last frame's rows drawn into targets that are kept, a depth pyramid of the whole picture, and a pass over every row. A frame drawn whole pays instead for every row, buried or not. What lies buried is what stands deeper than the eye reaches, so what culling can save follows from how many layers of atoms and sticks stand behind a pixel, which the rows' own sizes and the camera tell without asking the card. A framework is a few layers deep and nearly all of it shows; a metal of the same size is many.
 *
 * The constants are read off timed frames of a porous framework and of a close-packed metal, from two thousand to four million atoms, near and far, drawn both ways; they are in pixels, since a card slow to shade is as slow to build the pyramid.
 */

/** The layers of atoms' and sticks' squares the eye reaches through, about, before what stands behind is buried. */
const SEEN_LAYERS = 4.5;
/** The room one atom of a condensed solid takes, Å³. */
const SITE_VOLUME = 15;
/** The face a cube shows, averaged over every way it can be turned, over the area of one side (Cauchy: a quarter of a convex body's surface). */
const SHOWN_FACE = 1.5;
/** What a row costs whole beside the pixels it shades, in pixels: drawn, and off the picture. */
const ROW_PIXELS = 25;
const AWAY_PIXELS = 5;
/** What a pixel of a buried square costs, over one of the pyramid's: many are turned away by the depth before they are shaded. */
const BURIED_PIXEL = 0.5;
/** What culling costs before it saves anything: pixels, a share of the picture's own, and so many a row tested. */
const OWN_PIXELS = 5e6;
const OWN_SHARE = 0.65;
const TESTED_PIXELS = 4;
/** What culling must save over what it costs for a frame drawn whole to turn to it, and under which a culled one turns back: changing costs a frame its targets, so the two stand apart. */
const TAKEN_UP = 1.25;
const LET_GO = 0.8;

/**
 * What culling would save over what it would cost: `rows` atoms and sticks whose squares cover `footprint` Å², of which `sites` are atoms, drawn at `scale` pixels an ångström into a picture of `pixels`.
 */
export function cullingWorth(rows: number, footprint: number, sites: number, scale: number, pixels: number): number {
  const face = SHOWN_FACE * (SITE_VOLUME * Math.max(1, sites)) ** (2 / 3);
  const inView = Math.min(1, pixels / (face * scale * scale));
  const shown = Math.min(1, (SEEN_LAYERS * face) / Math.max(footprint, 1e-9));
  const buried = BURIED_PIXEL * footprint * scale * scale * inView * (1 - shown);
  const spared = rows * (ROW_PIXELS * inView * (1 - shown) + AWAY_PIXELS * (1 - inView));
  return (buried + spared) / (OWN_PIXELS + OWN_SHARE * pixels + TESTED_PIXELS * rows);
}

/** Whether to cull `items` in this frame, `culling` being whether the last one was. */
export function cullingPays(items: readonly Item[], view: FrameView, culling: boolean): boolean {
  let rows = 0;
  let sites = 0;
  let footprint = 0;
  let scale = 0;
  const across = (view.projection.elements[5] * view.height) / 2;
  const flat = view.projection.elements[15] > 0.5;
  for (const item of items) {
    if (!item.culled && !item.layered) continue;
    rows += item.count;
    if (item.kind === "atoms") sites += item.count;
    footprint += item.rows ? footprintOf(item.rows, item.kind === "bonds") : 0;
    scale = Math.max(scale, flat ? across : across / Math.max(1, -item.modelView.elements[14]));
  }
  if (!rows) return false;
  if (ALWAYS) return true;
  const [width, height] = drawnSize(view);
  return cullingWorth(rows, footprint, sites || rows, scale, width * height) >= (culling ? LET_GO : TAKEN_UP);
}
