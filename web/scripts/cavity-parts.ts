/** The cavities' marks and regions as the viewer draws them, for the checks that ask about one part: what the feature gives (`src/features/cavity`) handed to the drawing it is given to. */
import type { Mark, SceneInputs } from "../src/engine/scene-layers";
import { cavityLayer } from "../src/features/cavity/layer";
import { cavityMarks, type CavityMark } from "../src/features/cavity/marks";
import { cavityRegions } from "../src/features/cavity/regions";
import { SettingsSchema } from "../src/settings/schema";
import type { Frames } from "../src/state/playback";
import type { SlotPlace } from "../src/engine/tracked-markers";
import type { SceneUniforms } from "../src/viewer/gl/imposters";
import { MarkerLayer, type MarkerUpdate } from "../src/viewer/gl/marker-layer";
import { rideOf as rideFrom } from "../src/viewer/framework-ride";
import { MarkBand } from "../src/viewer/mark-band";
import { copiesOf, drawnMarks, markKey, shellsOf, type DrawnCopy, type Shell } from "../src/viewer/marks";
import { planMarkText } from "../src/viewer/mark-text";
import { regionVolume as volumeOf } from "../src/viewer/region-volume";
import { markMoves } from "../src/engine/mark-moves";
import type { CavityDocument, CavityOverride, Cell, Mat3, SceneDocument, Settings, Vec3 } from "../src/types";

type Overrides = Record<string, CavityOverride>;
const DEFAULTS = SettingsSchema.parse({});
const PLACED = { cartesian: [0, 0, 0] as Vec3, boundaryImages: [] };
const EMPTY = { cavities: [], lattice: {}, guests: [] } as unknown as SceneDocument;
const inputs = (document: SceneDocument, settings: Settings, overrides: Overrides = {}): SceneInputs => ({ document, settings: { ...DEFAULTS, ...settings }, overrides });
const about = (cavity: CavityDocument, document: SceneDocument, settings: Settings, override?: CavityOverride) => ({
  marks: cavityMarks(inputs({ ...document, cavities: document.cavities.map((each) => ({ ...PLACED, ...each })) }, settings, override ? { [cavity.label]: override } : {})),
  mark: cavityMarks(inputs({ ...document, cavities: [{ ...PLACED, ...cavity }] }, settings)).still[0],
});

/** One cavity's copies. */
export function markersFor(cavity: CavityDocument, document: SceneDocument, settings: Settings, override: CavityOverride | undefined, cells: readonly Cell[]): DrawnCopy[] {
  const { marks, mark } = about(cavity, document, settings, override);
  return copiesOf(mark, marks.paint(mark), marks.look, { document, settings, cells });
}
export const markerShells = (copies: readonly DrawnCopy[], settings: Settings): Shell[] => shellsOf(copies, cavityMarks(inputs(EMPTY, settings)).look);
export const markersBlend = (settings: Partial<Settings>): boolean => cavityMarks(inputs(EMPTY, settings as Settings)).look.blend;
export function cavityKey(cavity: CavityDocument, document: SceneDocument, settings: Settings, override: CavityOverride | undefined, cellsKey: string): string {
  const { marks, mark } = about(cavity, document, settings, override);
  return markKey(mark, marks.paint(mark), marks.look, settings, cellsKey);
}
export const drawnMarkers = (document: SceneDocument, settings: Settings, overrides: Overrides, cells: readonly Cell[]) =>
  drawnMarks([cavityLayer()(inputs(document, settings, overrides))!], { document, settings, cells });

export function regionVolume(document: SceneDocument, settings: Settings, cells: readonly Cell[] = [], overrides: Overrides = {}) {
  const regions = cavityRegions(inputs(document, settings, overrides));
  return regions && volumeOf(regions, document, settings, cells);
}

export function rideOf(document: SceneDocument, frames: Frames | null, of: "regions" | "spheres") {
  const given = inputs(document, { showCavities: true, cavityMode: "regions", smoothMotion: true, smoothMotionDamping: 10 } as Settings);
  const standsFor = of === "spheres" ? cavityMarks(given).standsFor : cavityRegions(given)?.standsFor ?? cavityMarks({ ...given, document: { ...document, frames: { ...document.frames!, cavityTrack: undefined } } }).standsFor;
  return standsFor && rideFrom(document, frames, standsFor);
}

/** The cavities of a run as the marker service tracks them, each slot's shape the cavity it stands for. */
export class CavityBand extends MarkBand {
  constructor(document: SceneDocument, damping = 10) {
    const { still, series } = cavityMarks(inputs(document, { showCavities: true, smoothMotion: damping > 0, smoothMotionDamping: damping } as Settings));
    super(series ?? { of: {}, count: document.frames?.count ?? 1, frame: () => still, links: () => [] }, document.lattice, series !== null);
  }
  get followed() { return this.engine.followed; }
  cavities(frame: number): CavityDocument[] { return this.marks(frame).map((mark) => (mark as CavityMark).cavity); }
  still(frame: number) { return this.engine.still(frame).map((slot) => ({ ...slot, shape: cavityOf(slot.shape.payload) })); }
  step(first: number) { return this.engine.step(first).map((slot) => ({ ...slot, shape: cavityOf(slot.shape.payload) })); }
  between(from: number, to: number, phase: number) {
    const { slots, along } = this.engine.between(from, to, phase);
    return { slots: slots.map((slot) => ({ ...slot, shape: cavityOf(slot.shape.payload) })), along };
  }
  place(slot: { shape: CavityDocument }, along: number, into: SlotPlace) { return this.engine.place(slot as never, along, into); }
  timeline(shown: (frame: number, label: string) => boolean = () => true) {
    const timeline = this.engine.timeline((frame, id) => shown(frame, this.nameOf(id)));
    return { ...timeline, shapes: new Map([...timeline.shapes].map(([key, item]) => [key, { ...cavityOf(item.payload), cartesian: item.center, boundaryImages: item.images }])) };
  }
}
const cavityOf = (mark: Mark): CavityDocument => (mark as CavityMark).cavity;

/** One viewer's cavity markers, brought up to a scene as the viewport does. */
export class CavityLayer extends MarkerLayer {
  show(document: SceneDocument, settings: Settings, overrides: Overrides, cells: readonly Cell[], shared: Partial<SceneUniforms>, options: MarkerUpdate): void {
    this.update(cavityMarks(inputs(document, settings, overrides)), { document, settings, cells }, shared, options);
  }
}

export interface CavitySpot { label: string; at: Vec3; radius: number; own: boolean }
export type CavityTextSpec = NonNullable<SceneDocument["cavityText"]>[number];
export function planCavityText({ specs, spots, ...given }: { specs: readonly CavityTextSpec[]; spots: readonly CavitySpot[] } & Pick<Parameters<typeof planMarkText>[0], "lens" | "widthOf" | "marks">) {
  return planMarkText({ ...given, inCamera: (point) => point, behind: () => false,
    words: [{ kind: "cavity", specs: specs.map(({ labels, ...spec }) => ({ ...spec, ids: labels })), spots: spots.map(({ at, ...spot }) => ({ ...spot, center: at })) }] });
}

/** Which cavity of one scene is which of the next, by the names the two give them. */
export function cavityMoves(before: SceneDocument, after: SceneDocument, matrix: Mat3, inverse: Mat3) {
  const given = { showCavities: true, smoothMotion: false } as Settings;
  const oneRun = before.selectionRun !== undefined && before.selectionRun === after.selectionRun;
  return markMoves(cavityMarks(inputs(before, given)).still, cavityMarks(inputs(after, given)).still, { matrix, inverse, oneRun })
    .map(({ name, before: previousLabel, ...move }) => ({ ...move, label: name, previousLabel }));
}
