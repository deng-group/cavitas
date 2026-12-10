import { motionDamping } from "../lib/cell-damping";
import { useMemo, useRef, useState } from "react";
import { CavityLayer } from "./gl/cavity-layer";
import { GeometryVersion } from "./geometry-key";
import { timeOpening } from "../lib/open-timing";
import { useCavitySearch } from "../state/cavities";

import { Object3D } from "three";
import { useScene } from "../state/store";
import { pointsFor } from "../state/pose-records";

import { type DashSites } from "./points/dashes";

import type { CameraHome } from "./frame";

import { type Tag } from "./fog";

import { type Playback } from "./playback";

import { usePlayback } from "../state/playback";

import { useRuntime } from "../state/runtime";

import { inPane } from "../shell/protocol";

import { type MemberStep } from "./step";
import { admitted } from "./shapes";
import { pastThreshold } from "./points/eligible";
import { cavityPaint } from "./cavity-paint";

import { sizeKey } from "../lib/sizes";
import { contextShown } from "../document/context";

import { useImmersive } from "../state/immersive";
import { type Viewer } from "./gl/viewer";

import { type Positions } from "./gl/positions";
import { type DrawnScene } from "./gl/scene";

import { type ShapeLayer } from "./gl/shapes";

import type { Cell, SceneDocument, SitePoints } from "../types";

import { deferred } from "./viewport-helpers";
export function useViewportState() {

  const runtime = useRuntime();

  const hostRef = useRef<HTMLDivElement>(null);

  const viewerRef = useRef<Viewer | null>(null);

  const sceneRef = useRef<DrawnScene | null>(null);

  /** Atoms on their way in, by the rebuild they came with, and layers of atoms on their way out (`viewer/fade.ts`). */
  const fadesRef = useRef({
    arriving: new Map<string, { began: number; keys: Set<string> }>(),
    leaving: [] as { layer: DrawnScene; began: number; undetail: () => void }[],
    count: 0,
    tick: 0,
  });

  /** Takes the standing scene's detail off the viewer's per-frame plan. */
  const unplanRef = useRef<(() => void) | null>(null);

  /** Stops hearing a fetched sequence's arrivals. */
  const unstreamRef = useRef<(() => void) | null>(null);

  const texturesRef = useRef<Positions | null>(null);

  const cellsRef = useRef<Cell[]>([]);

  const tagsRef = useRef<Tag[]>([]);

  const cavityRef = useRef<CavityLayer | null>(null);

  const cavityContinuousRef = useRef(true);

  const builtRef = useRef("");

  const markerRootRef = useRef<Object3D | null>(null);

  const markerRef = useRef(0);

  const frameRef = useRef<ShapeLayer | null>(null);

  /** A points scene's frame layer reads its dashes' sites from textures of their own (`points/dashes.ts`). */
  const dashesRef = useRef<DashSites | null>(null);

  const hullRef = useRef<ShapeLayer | null>(null);
  const volumeRef = useRef<ShapeLayer | null>(null);

  const sheetRef = useRef<ShapeLayer | null>(null);

  /** The cut and frame the last rebuild drew, so a rebuild for a changed cut knows not to fade. */
  const builtCutRef = useRef({ cut: "null", frame: 0 });

  const pendingRef = useRef(false);

  const framedRef = useRef(false);

  const homeRef = useRef<CameraHome | null>(null);

  const cameraRef = useRef(0);

  const wasPlayingRef = useRef(usePlayback.of(runtime).getState().playing);


  const playbackRef = useRef<Playback | null>(null);

  // Which frame the last draw landed on, so a step taken by hand knows where
  // it is coming from. The store holds where the playhead *is*, never where
  // it was.
  const cameFromRef = useRef(0);

  // The scene the last rebuild drew, so a step from one member of a set to the
  // next knows what it is stepping *from*. The store holds the member that is
  // open and nothing about the one before it, and the rebuild below runs for
  // two unrelated reasons — a new document, and a style that needs new
  // geometry — which this is also what separates.
  const shownRef = useRef<{ document: SceneDocument; positions: SitePoints; cursor: number } | null>(
    null,
  );

  const stepRef = useRef(0);

  // When the slide in flight is due to land, so a rebuild that interrupts it
  // finishes it in the time it had left rather than starting a second one.
  const landsRef = useRef(0);

  const runningStepRef = useRef<{
    step: MemberStep; settled: SitePoints; began: number; duration: number;
  } | null>(null);

  const [ready, setReady] = useState(false);

  // How many times the GPU has handed this canvas's context back. A restored
  // context draws again and holds nothing, so the count is a dependency of the
  // rebuild below: without it a viewer whose context was evicted and returned
  // sits at its last picture until the document changes, which in a notebook
  // cell nobody is re-running is never.
  const [restored, setRestored] = useState(0);

  const compiledRef = useRef(false);

  const document = useScene((state) => state.document);

  const settings = useScene((state) => state.settings);

  const boxPage = useScene((state) => state.boxPage);

  const cutPage = useScene((state) => state.cutPage);

  const cutDraft = useScene((state) => state.cutDraft);

  const boxMoving = useScene((state) => state.boxMoving);

  const boxDraft = useScene((state) => state.boxDraft);

  const immersive = useImmersive((state) => state.active);

  const overrides = useScene((state) => state.cavityOverrides);

  const poses = useScene((state) => state.poses);

  const framePoses = useScene((state) => state.framePoses);

  const positions = useMemo(() => pointsFor(document, poses), [document, poses]);

  // The RAF driver owns the live scene while playing. Keeping the viewport's
  // index selector constant during that period avoids a React render/effect
  // pass for every clock tick; the rail and caption have their own small
  // subscriptions for the UI that actually changes.
  const playIndex = usePlayback((state) => state.playing ? -1 : state.index);

  // With periodic context off a moved box holds what is inside it at the frame
  // on screen, so a sequence is placed again at every frame, playing or not; a
  // cut plane cuts at the frame on screen, so it does too.
  const placedFrame = usePlayback((state) =>
    (!contextShown(settings, document) || settings.cut) && Boolean(document.frames) ? state.index : -1);

  const playing = usePlayback((state) => state.playing);

  const seeking = usePlayback((state) => state.seeking);

  const positionsRef = useRef(deferred(positions)).current;

  const searchFailed = useCavitySearch(state => state.failed);

  const geometry = useRef<GeometryVersion | null>(null);
  geometry.current ??= new GeometryVersion();
  const structureKey = useMemo(() => timeOpening(document, "geometry_key", () => geometry.current!.of(document)), [document]);

  // Which atoms are drawn at all: only the lattice repeat decides that, and
  // only that is worth rebuilding every instance buffer for.
  // A bond leaving the drawn cells brings the atom at its far end with it, so
  // turning those bonds off takes atoms out of the scene rather than sticks.
  //
  // The style keys the old renderer needed are folded in here. A sphere scale
  // or a stick radius is a per-instance attribute rather than a uniform, so it
  // is a rebuild of the instance buffers — which is four typed-array writes and
  // no re-mesh, where before it was a restyle of every model in the lattice.
  // A cut plane is one uniform a points scene reads each frame, not a rebuild
  // of its geometry: past the points threshold the plane is moved in place
  // (`viewport-appearance.tsx`), so a cut change does not pay the scene build
  // again. Under the threshold the WebGL scene is cut while it is built, so the
  // cut rides the key there.
  const atomsKey = JSON.stringify([
    settings.repeat,
    settings.window,
    pastThreshold(document) ? null : settings.cut,
    placedFrame,
    settings.periodicContext,
    settings.showPeriodicContext,
    settings.showGuestPeriodicContext,
    settings.boundaryPadding,
    settings.completeBondsAcrossFaces,
    settings.stretchedBondThreshold,
    // Which table sizes a sphere is a per-instance radius like the scale beside
    // it, so it is a buffer rewrite and belongs here. Left out, the panel's
    // preset buttons would move the setting and nothing else -- the same bug
    // the cavity styles had, recorded below.
    ...sizeKey(settings),
    settings.saturation,
    // The parts decide which group each atom lands in, so a change to them is a
    // regrouping and not a uniform write. They ride in the document rather than
    // in the settings, so this only moves when the scene itself is swapped.
    document.parts,
  ]);

  // How those same atoms are drawn, which is one uniform per group: a guest's
  // strength, a neighbouring cell's fade and periodic context's independent
  // override are the difference between a slider that follows the pointer and
  // one that rebuilds the lattice under it.
  const opacityKey = JSON.stringify([
    settings.guestEdgeOpacity,
    settings.frameworkOpacity,
    settings.periodicOpacity,
    settings.periodicGuestOpacity,
    settings.periodicContextOpacity,
    settings.guestOpacity,
  ]);

  // Selection is deliberately absent: opening a cavity in the panel changes
  // nothing about the picture, so it must not cost a rebuild of every shape.
  //
  // The markers and the frame around them are keyed apart. They change for
  // unrelated reasons, and rebuilding the cell edges and every cross-boundary
  // bond on each frame of a colour drag was most of what that drag cost.
  const cavityKeys = JSON.stringify([
    motionDamping(settings),
    settings.showCavities,
    // Which markers the filter leaves, rather than the settings it reads to
    // decide. The floor and the count are one filter in two controls, and a
    // list of its inputs is a second copy of that fact: the count was added to
    // the filter and not to this list, so "Top k" moved the number the panel
    // counted with while the picture kept every marker it already had -- the
    // list said one of eight over a scene still drawing eight. Keying the
    // answer cannot fall out of step with the question, and it keeps the
    // property the floor was listed for in the first place: a drag that crosses
    // no cavity's radius admits the same labels, so it rebuilds nothing.
    admitted(document.cavities, settings).map((cavity) => cavity.label),
    // What a marker is painted as, which is the whole of its appearance: left
    // out of this list, the Style buttons moved the setting and nothing else.
    settings.cavityStyle,
    settings.cavityMode,
    settings.cavityHidesBehind,
    settings.cavityOpacity,
    settings.cavityBorderMode,
    settings.cavityBorderWidth,
    settings.cavityBorderOpacity,
    settings.cavityBlend,
    settings.labelCavities,
    settings.cavityLabelOpacity,
    settings.labelsInFront,
    settings.labelPeriodicCavities,
    settings.showPeriodicCavities,
    settings.showBoundaryCavityImages,
    settings.periodicCavityOpacity,
    settings.periodicCavityBorderWidth,
    settings.periodicCavityBorderOpacity,
    settings.periodicOpacity,
    settings.saturation,
    cavityPaint(document, settings).key,
    settings.window,
    Boolean(boxPage),
    overrides,
  ]);

  const frameKey = JSON.stringify([
    boxPage,
    boxDraft,
    cutPage,
    cutDraft,
    settings.cut,
    settings.window,
    settings.light,
    settings.showUnitCell,
    settings.cellColor,
    settings.cellWidth,
    settings.completeBondsAcrossFaces,
    settings.stretchedBondThreshold,
    settings.periodicOpacity,
    // Both the cross-boundary bonds and the declined dashes are sized from the
    // stick radius.
    settings.stickRadius,
    settings.showDeclinedBonds,
    settings.declinedBondThreshold,
  ]);

  // The polyhedra are keyed apart from the frame for the same reason the frame
  // is keyed apart from the markers: they are rebuilt for two settings of their
  // own, and nothing else in the scene should pay for those.
  const polyhedraKey = JSON.stringify([
    revisionOf(document?.polyhedra),
    settings.window,
    settings.light,
    settings.showPolyhedra,
    settings.polyhedraOpacity,
    settings.polyhedraColor,
    document?.parts?.map((part) => [part.name, part.style?.polyhedraColor, part.style?.polyhedra]),
    settings.periodicOpacity,
    // A polyhedron takes its colour from the same element table the atoms do,
    // so it has to be rebuilt when that table is filtered or the solid and the
    // atom at the middle of it would disagree.
    settings.saturation,
    // A cavity's region is drawn in this layer (`placed-shapes.ts`).
    settings.showCavities,
    settings.cavityMode,
    settings.channelWallColor,
    settings.regionOutline,
    settings.regionOutlineWidth,
    settings.regionOutlineColor,
    settings.regionOutlineOpacity,
    settings.regionCrease,
    settings.cavityOpacity,
    // The far cells' regions are painted as the near ones are, by the cavities' colour scheme.
    cavityPaint(document, settings).key,
    settings.showPeriodicCavities,
    settings.periodicCavityOpacity,
    document?.cavityRegions?.regions.length,
    document?.frames?.cavityTrack?.regions?.length,
  ]);

  // The density layer stands in the cells, still while frames play: rebuilt only for its own settings and the box.
  const volumeKey = JSON.stringify([
    settings.window,
    settings.cut,
    settings.periodicOpacity,
    settings.showVolume,
    settings.volumeMode,
    settings.volumeOpacity,
    settings.volumeColor,
  ]);

  /** The layers standing beside the atoms, for a uniform that reaches all of them. */
  /** How far in the moving box's surroundings are, 0 to 1 before easing, where that is heading, and its animation frame. */
  const aroundRef = useRef({ value: 0, target: 0, tick: 0, at: 0 });

  // The picture fades in once it is first drawn, rather than the canvas
  // standing blank and the structure arriving in one cut. A pane's is the
  // page's to fade, with every other pane on screen.
  const [drawn, setDrawn] = useState(inPane(runtime));
return { runtime, hostRef, viewerRef, sceneRef, fadesRef, unplanRef, unstreamRef, texturesRef, cellsRef, tagsRef, cavityRef, cavityContinuousRef, builtRef, markerRootRef, markerRef, frameRef, dashesRef, hullRef, volumeRef, sheetRef, builtCutRef, pendingRef, framedRef, homeRef, cameraRef, wasPlayingRef, playbackRef, cameFromRef, shownRef, stepRef, landsRef, runningStepRef, ready, setReady, restored, setRestored, compiledRef, document, settings, boxPage, cutPage, cutDraft, boxMoving, boxDraft, immersive, overrides, poses, framePoses, positions, playIndex, placedFrame, playing, seeking, positionsRef, searchFailed, structureKey, atomsKey, opacityKey, cavityKeys, frameKey, polyhedraKey, volumeKey, aroundRef, drawn, setDrawn };
}

const revisions = new WeakMap<object, number>();
let lastRevision = 0;
/** A number standing for one object, the same for as long as it lives: a key that changes when the object is replaced. */
function revisionOf(value: unknown): number {
  if (typeof value !== "object" || value === null) return 0;
  let revision = revisions.get(value);
  if (revision === undefined) revisions.set(value, (revision = ++lastRevision));
  return revision;
}
