import { htmlBoot } from "../../state/html-boot";
/**
 * Which scenes the points path draws (`spec/rendering/full-view.md` and `webgpu.md`, "The points path"), decided
 * before anything of the scene is built.
 */
import type { SceneDocument, Settings } from "../../types";
import { sitesOf } from "../../document/sites";
import { isBondTable } from "../../document/bonds";
import { drawnCells } from "../../lib/cells";
import { contextShown } from "../../document/context";
import { MOST_ELEMENTS } from "./wgsl";

/**
 * Sites from which a lone viewer's scene is drawn through the points path. *(decided under the user's delegation,
 * 2026-10-23)*
 */
export const POINTS_FROM_SITES = 2_000_000;

/**
 * `window.__CAVITAS_POINTS__`, read once at boot: `false` never draws through the points path, a number replaces
 * `POINTS_FROM_SITES` (for measuring a smaller scene on the path); anything else leaves the threshold.
 */
export const pointsFrom: number = (() => {
  const asked = htmlBoot("__CAVITAS_POINTS__");
  if (asked === false) return Infinity;
  if (typeof asked === "number" && asked >= 0) return asked;
  return POINTS_FROM_SITES;
})();

/** Whether a scene of this many sites is past the threshold at all. */
export const pastThreshold = (document: Pick<SceneDocument, "sites">): boolean => sitesOf(document).length >= pointsFrom;

/** What the scene is drawn in, as the viewport knows it. */
export interface Placement {
  /** Why the viewer cannot draw a points scene at all (`Viewer.pointsRefusal`), or null. */
  readonly refusal: string | null;
  /** The scene plays a sequence of frames. */
  readonly frames: boolean;
  /** Its frames are streamed and composed in a worker, packed at eight bytes a site (`FrameStream.offThread`). */
  readonly packed: boolean;
  readonly atomChannels?: boolean;
}

/** The reasons the last scene past the threshold was refused, empty where it was drawn as points, null under it. */
let lastRefusals: string[] | null = null;
export const pointsWereRefused = (refusals: string[] | null): void => {
  lastRefusals = refusals;
};
/** For `renderedBy()`: whether the scene is past the threshold, and why the points path refused it. */
export const pointsReport = (): { pointsFrom: number; pointsRefused: string[] | null } => ({ pointsFrom, pointsRefused: lastRefusals });

/** Every reason the points path cannot draw this scene, by name; empty where it can. Asked only past the threshold. */
export function pointsRefusals(document: SceneDocument, settings: Settings, placement: Placement): string[] {
  const reasons: string[] = [];
  if (placement.atomChannels) reasons.push("active atom channels");
  if (placement.refusal) reasons.push(placement.refusal);
  // A run plays through the points path when its frames come packed from the composer's worker (`points/frames.ts`).
  const played = placement.frames || Boolean(document.frames);
  if (played && !placement.packed) reasons.push("a sequence whose frames are not streamed and packed in a worker");
  if (document.periodicContext && !(played && placement.packed)) reasons.push("a run's periodic context");
  if (drawnCells(document.lattice, settings.repeat, settings.periodicOpacity).length !== 1) reasons.push("a repeat past one cell");
  if (played && settings.cut) reasons.push("a cut plane on a played run");
  if (contextShown(settings, document) && settings.periodicContext === "manual" && settings.boundaryPadding > 0) reasons.push("boundary padding");
  if (document.guestIndices.length) reasons.push("guests");
  if (document.parts?.length) reasons.push("parts");
  if (document.copies.length) reasons.push("molecule copies");
  if (document.mixedSites && Object.keys(document.mixedSites).length) reasons.push("mixed sites");
  if (settings.showOutline) reasons.push("an outline");
  if (settings.showPolyhedra && document.polyhedra) reasons.push("polyhedra");
  if (settings.frameworkOpacity < 1 || (settings.completeBondsAcrossFaces && settings.periodicContextOpacity < 1)) {
    reasons.push("a translucent framework");
  }
  const symbols = (document.sites as { symbols?: readonly string[] }).symbols ?? [...new Set(sitesOf(document).symbols())];
  if (symbols.length > MOST_ELEMENTS) reasons.push(`more than ${MOST_ELEMENTS} elements`);
  if (multipleBonds(document)) reasons.push("bonds of order two or more");
  return reasons;
}

/** Whether any bond is drawn as more than one lane. */
function multipleBonds(document: SceneDocument): boolean {
  const cell = document.bonds;
  if (isBondTable(cell)) {
    for (const order of cell.order) if (order > 1) return true;
  } else if (cell?.some((bond) => !Array.isArray(bond) && (bond.order ?? 1) > 1)) return true;
  const cross = document.crossBonds as { order?: ArrayLike<number> } | { order?: number }[] | undefined;
  if (Array.isArray(cross)) return cross.some((bond) => (bond.order ?? 1) > 1);
  const orders = cross?.order;
  if (orders) for (let at = 0; at < orders.length; at += 1) if (orders[at] > 1) return true;
  return false;
}
