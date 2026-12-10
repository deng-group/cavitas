import type { SceneDocument, Settings, SitePoints, Vec3 } from "../types";
import { readableInk } from "../lib/color";
import type { DrawnGroup } from "./drawn";
import type { Ball, Lens } from "./arrows";
import { haloOf, PRINTED, type LabelRun, type LabelSpec } from "./labels";
import { groundOf, inkRuns, layoutLines, measureLabel, measureRuns, paintLeader } from "./label-paint";
import { calloutsDue, placeCallouts, type CalloutMemory, type LiveCallout } from "./live-callouts";
import type { Point } from "./label-geometry";
import { planAtomText } from "./atom-text";
import { planCavityText, type CavitySpot } from "./cavity-text";
import { shapeLabels } from "./placed-shapes";
import { drawnBalls, sceneLens, targetOf, textWidth, together } from "./mark-scene";
import type { Viewer } from "./gl/viewer";

/**
 * The text of every labelled object drawn over the live canvas: `text=` labels, a shape's `text`, `atom_text` and
 * `cavity_text`, from the same scene fields and in the same look a picture inks them in.
 *
 * Each stands centred on its object's anchor -- a label on the middle of its atoms, a shape's on its centre (a line's
 * on its middle), an atom's on the atom, a cavity's on its marker -- facing the screen at its own type size in CSS
 * pixels, and follows its anchor as the camera turns, zooms and pans and as frames play. There is no search for an
 * empty place and no leader for these: that is the picture's (`labels.ts`). A callout (`callout=True`) is the one that
 * searches live: it stands out on its leader where the picture's planner puts it, kept steady from draw to draw
 * (`live-callouts.ts`). A text whose box stands wholly off the canvas, or whose anchor is behind the camera, is not
 * drawn. It is an overlay, so a covered object's text still reads.
 */

/** One text over the live canvas: its box in CSS pixels of the canvas, and how it is inked. */
export interface ShownText {
  kind: "label" | "shape" | "atom" | "cavity" | "callout";
  text: string;
  runs: LabelRun[];
  /** Its anchor on screen, CSS pixels. */
  at: [number, number];
  box: { left: number; top: number; width: number; height: number };
  /** From the box's top to the first line's baseline. */
  baseline: number;
  size: number;
  color: string;
  /** The border's colour round the glyphs, or null for none, and its reach beyond them in em. */
  halo: string | null;
  haloEm: number;
  weight: number;
  /** A callout's leader, from its box to what it names, and the dot at a bare point it names, CSS pixels. */
  leader?: [Point, Point];
  pointer?: Point | null;
}

export interface LiveTextScene {
  viewer: Viewer;
  document: SceneDocument;
  settings: Settings;
  groups: readonly DrawnGroup[];
  positions: SitePoints;
  /** Every cavity marker drawn, in the scene's own frame (`cavitySpots`). */
  cavities: readonly { label: string; center: Vec3; radius: number; own: boolean }[];
  /** What the canvas remembers of its callouts between draws, and the page's clock now in ms; without them no callout is drawn. */
  callouts?: CalloutMemory;
  now?: number;
}

/** Whether the scene carries any text an object shows. */
export function carriesText(document: SceneDocument): boolean {
  return !!(document.text?.length || document.atomText?.length || document.cavityText?.length || document.shapes?.some((shape) => shape.text !== undefined));
}

/** Every text the live canvas shows for the camera as it stands. */
export function planShownText({ viewer, document, settings, groups, positions, cavities, callouts, now = 0 }: LiveTextScene): ShownText[] {
  if (!carriesText(document)) return [];
  const { inCamera, behind, lens } = sceneLens(viewer);
  const face = getComputedStyle(window.document.body).fontFamily || "sans-serif";
  const ruler = rulerOf();
  const widthOf = (runs: readonly LabelRun[]) => textWidth(runs, face, ruler);
  const ground = settings.background;
  const ink = readableInk(ground);
  const shown: ShownText[] = [];

  const calloutSpecs: { key: string; spec: LabelSpec }[] = [];
  for (const [index, spec] of (document.text ?? []).entries()) if (spec.callout) calloutSpecs.push({ key: `${index}:${spec.text}`, spec });
  // A plan weighs callouts against every atom and bond drawn; between plans they need only their own atoms.
  const planning = !!callouts && calloutsDue(callouts, now, calloutSpecs.map(({ key }) => key));
  const named = new Set<number>();
  for (const spec of document.text ?? []) for (const site of spec.sites) named.add(site);
  for (const spec of document.atomText ?? []) for (const site of spec.sites) named.add(site);
  const { home, copies, balls, rods } = planning && calloutSpecs.length
    ? drawnBalls({ document, settings, groups, positions, inCamera, behind })
    : named.size
      ? drawnBalls({ document, settings, groups, positions, inCamera, behind, only: named })
      : { home: new Map<number, Ball>(), copies: new Map<number, Ball[]>(), balls: [], rods: [] };

  const centred = (kind: ShownText["kind"], spec: LabelSpec, anchor: Vec3) => {
    const at = lens.screen(anchor);
    const weight = 400;
    const block = layoutLines(spec.runs, spec.size, (line) => measureRuns(line, spec.size, face, ruler, weight).width);
    const halo = groundOf(spec, ground);
    shown.push({
      kind, text: spec.text, runs: spec.runs, at,
      box: { left: at[0] - block.width / 2, top: at[1] - block.height / 2, width: block.width, height: block.height },
      baseline: block.baseline, size: spec.size, color: spec.color ?? ink, halo, haloEm: halo === null ? 0 : haloOf(spec), weight,
    });
  };
  for (const spec of document.text ?? []) {
    if (spec.callout) continue;
    const group = together(spec, home, copies);
    if (!group.length) continue;
    const middle = mean(group.map((ball) => ball.at));
    centred("label", spec, spec.at ? [middle[0] + spec.at[0], middle[1] + spec.at[1], middle[2]] : middle);
  }
  for (const spec of shapeLabels(document)) {
    const anchor = inCamera(document.shapes![spec.shape!].center);
    if (!behind(anchor)) centred("shape", spec, anchor);
  }

  const printed = (kind: ShownText["kind"], marks: readonly { text: string; runs: LabelRun[]; at: [number, number]; size: number; color: string; halo: string | null; haloEm: number }[]) => {
    for (const mark of marks) {
      const block = layoutLines(mark.runs, mark.size, (line) => widthOf(line) * mark.size);
      shown.push({
        kind, text: mark.text, runs: mark.runs, at: mark.at,
        box: { left: mark.at[0] - block.width / 2, top: mark.at[1] - block.middle, width: block.width, height: block.height },
        baseline: block.baseline, size: mark.size, color: mark.color, halo: mark.halo, haloEm: mark.haloEm, weight: PRINTED.weight,
      });
    }
  };
  if (document.atomText?.length) {
    printed("atom", planAtomText({ specs: document.atomText, home, lens, widthOf, symbols: new Map() }).texts);
  }
  if (document.cavityText?.length) {
    const spots: CavitySpot[] = [];
    for (const { center, ...spot } of cavities) {
      const at = inCamera(center);
      if (!behind(at)) spots.push({ ...spot, at });
    }
    printed("cavity", planCavityText({ specs: document.cavityText, spots, lens, widthOf, marks: [] }).texts);
  }
  if (callouts && calloutSpecs.length) {
    const live: LiveCallout[] = [];
    for (const { key, spec } of calloutSpecs) live.push({ key, spec, own: targetOf(spec, { home, copies, inCamera, behind, cavities }) });
    const placed = placeCallouts(callouts, now, {
      callouts: live, balls, rods, lens, taken: shown.map((text) => text.box), measure: (spec) => measureLabel(spec, face, ruler),
    });
    for (const mark of placed) {
      const halo = groundOf(mark.spec, ground);
      shown.push({
        kind: "callout", text: mark.text, runs: mark.spec.runs, at: mark.leader![1], box: mark.box, baseline: mark.baseline,
        size: mark.spec.size, color: mark.color ?? ink, halo, haloEm: halo === null ? 0 : haloOf(mark.spec), weight: 400,
        leader: mark.leader!, pointer: mark.pointer,
      });
    }
  }
  return shown.filter((text) => inView(text, lens));
}

/** Whether any of a text's box, its border included, stands on the canvas. */
function inView({ box, haloEm, size }: ShownText, lens: Lens): boolean {
  const border = haloEm * size;
  return box.left + box.width + border > 0 && box.left - border < lens.width && box.top + box.height + border > 0 && box.top - border < lens.height;
}

/** Ink every text onto `painter`, whose canvas holds `pixels` device pixels per CSS pixel. */
export function paintShownText(painter: CanvasRenderingContext2D, texts: readonly ShownText[], pixels: number): void {
  const face = getComputedStyle(window.document.body).fontFamily || "sans-serif";
  for (const text of texts) {
    if (text.leader) paintLeader(painter, text.leader, text.pointer ?? null, { pixels, size: text.size, color: text.color, ground: text.halo, halo: text.haloEm });
    inkRuns(painter, text.runs, {
      left: text.box.left * pixels,
      baseline: (text.box.top + text.baseline) * pixels,
      size: text.size * pixels,
      face,
      weight: text.weight,
      color: text.color,
      ground: text.halo,
      halo: text.haloEm,
    });
  }
}

/**
 * The canvas laid over the viewer's, made the first time there is text to show, so a scene without any adds
 * nothing to the page. It takes no pointer: every gesture goes through to the scene under it.
 */
export function overlayOf(host: HTMLElement, existing: HTMLCanvasElement | null, needed: boolean): HTMLCanvasElement | null {
  if (existing || !needed) return existing;
  const overlay = window.document.createElement("canvas");
  overlay.dataset.cavitasText = "";
  overlay.setAttribute("aria-hidden", "true");
  overlay.style.cssText = "position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;";
  host.appendChild(overlay);
  return overlay;
}

/** Draw `texts` onto `overlay`, sized to the host at the device's pixel ratio. */
export function drawOverlay(overlay: HTMLCanvasElement, host: HTMLElement, texts: readonly ShownText[]): void {
  const pixels = window.devicePixelRatio || 1;
  const width = Math.max(1, Math.round(host.clientWidth * pixels));
  const height = Math.max(1, Math.round(host.clientHeight * pixels));
  if (overlay.width !== width) overlay.width = width;
  if (overlay.height !== height) overlay.height = height;
  const painter = overlay.getContext("2d");
  if (!painter) return;
  painter.clearRect(0, 0, width, height);
  paintShownText(painter, texts, pixels);
}

let ruler: CanvasRenderingContext2D | null = null;
function rulerOf(): CanvasRenderingContext2D {
  ruler ??= window.document.createElement("canvas").getContext("2d")!;
  return ruler;
}

function mean(points: readonly Vec3[]): Vec3 {
  const sum: Vec3 = [0, 0, 0];
  for (const point of points) for (let axis = 0; axis < 3; axis += 1) sum[axis] += point[axis];
  return [sum[0] / points.length, sum[1] / points.length, sum[2] / points.length];
}
