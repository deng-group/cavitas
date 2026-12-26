import { setCameraPreset } from "./camera";
import { useEffect } from "react";

import { Vector4 } from "three";
import { useScene, openingCamera } from "../state/store";
import { useCamera } from "../state/camera";
import { currentViewerHandle } from "./handle";


import { pastThreshold, pointsRefusals, pointsWereRefused } from "./points/eligible";
import { pointsScene } from "./points/scene";

import { HOME_FRAME, homeFrom, latticeBlockCentre, viewFrom, viewHoldingPoint } from "./frame";
import { distanceForScale } from "./gl/camera-math";

import { drawResting, drawStanding, holdPlayback, playbackFor } from "./playback";
import { motionWanted } from "./blend";
import { frameCoordinates, sceneFrames, usePlayback } from "../state/playback";

import { railIsDragged } from "../state/playhead";
import { usePicked } from "../state/picked";
import { useSelection } from "../state/selection";
import { memberStep } from "./step";
import { hullMeshes } from "./shapes";

import { lightDirectionFor, lightFloorFor } from "./shading";
import { rotate } from "./pivot";
import { drawnCells } from "../lib/cells";
import { elementHex } from "../lib/colors";

import { muted } from "../lib/color";

import { cellOrigin } from "./origin";
import { keptEntries, planeOf } from "./cut-plane";

import { positionsFor as texturesFor, rebindUnder } from "./gl/positions";
import { buildScene } from "./gl/scene";
import { mark } from "../lib/timeline";
import { drawnGroups, type DrawnGroup } from "./drawn";
import { groupedEntries } from "./periodic-context";
import { FADE_MOST_ATOMS, FADE_MS, aroundEntries, atomCount, drawnBox, drawnKeys, entryKey, leavingGroups, splitFading } from "./fade";
import { hullLayer } from "./gl/shapes";
import { placeRegions, regionsBound, stageRegions } from "./region-stage";
import { poseOf } from "./frame-pose";
import { redrawVolume } from "./viewport-volume";
import { shapeMeshes } from "./placed-shapes";
import { boxOfSites, framedBoxes, travelsOf, type BoxAt } from "./travelling";

import { sitesOf } from "../document/sites";
import { openingTimes } from "../lib/open-timing";
import { preparedScene } from "./gl/prepared-scene";

import type { ViewportContext } from "./viewport-context";
import { FRAME_MS, retire, placedDocument, sequenceFrames, listOf, samePoints } from "./viewport-helpers";

export function useViewportRebuild(ctx: ViewportContext) {

  // The atoms: every site of every drawn cell, and the bonds between them.
  useEffect(() => {
    const viewer = ctx.viewerRef.current;
    const markerRoot = ctx.markerRootRef.current;
    if (!ctx.ready || !viewer || !markerRoot) return;
    const openingPrepared = !ctx.framedRef.current ? preparedScene(ctx.document, ctx.settings) : undefined;

    // This runs for two unrelated reasons — the scene changed, or a style did
    // that needs new geometry — and telling them apart is what decides whether
    // this rebuild is a *step* onto another structure or the same structure
    // redrawn. A style change is not a step and must not be animated as one.
    const shown = ctx.shownRef.current;
    const cursor = useSelection.of(ctx.runtime).getState().cursor;
    const stepped = shown !== null && shown.document !== ctx.document && shown.cursor !== cursor;
    const built = JSON.stringify([ctx.structureKey, ctx.atomsKey, ctx.restored]);
    if (shown && !stepped && ctx.builtRef.current === built) {
      // A feature's answer (or relabelling) changes no framework geometry. Keep
      // its buffers, textures, camera and running morph exactly as they are.
      ctx.shownRef.current = { document: ctx.document, positions: ctx.positions, cursor };
      ctx.continuousRef.current = true;
      ctx.requestDraw(viewer, { markers: true });
      return;
    }
    ctx.builtRef.current = built;
    const rebuildStarted = performance.now();

    // A cell is stored from one corner, so changing its lattice changes the
    // world position of its centre even when the two structures describe the
    // same material. Keep the old block centre long enough to register the new
    // one to it below. Otherwise a step between two relaxed cells reads as a
    // camera twitch: every edge jumps together before the atoms have moved.
    // Taken playing or not: the same frame is the same picture whichever way it was reached.
    const previousLatticeCentre =
      stepped && shown
        ? latticeBlockCentre(
            shown.document.lattice.matrix,
            ctx.cellsRef.current.map((cell) => cell.offset),
            cellOrigin(useScene.of(ctx.runtime).getState().settings),
          )
        : null;
    // Where the atoms are at this instant, which part way through a slide is
    // not where either member puts them. A feature's answer landing rebuilds this
    // scene while a step is still in flight — that is its ordinary timing, not
    // a race — and a rebuild that took the member's own coordinates would snap
    // the atoms to the landing frame and leave the rest of the slide undrawn.
    const carried = ctx.stepRef.current !== 0 ? ctx.positionsRef.current : null;
    const left = ctx.landsRef.current - performance.now();
    const running = ctx.runningStepRef.current;
    // Analysis or styling can replace the scene while its destination stays
    // the same. Keep the original path and clock, including rigid rotations.
    const resume = !stepped && running && left > FRAME_MS &&
      samePoints(running.settled, ctx.positions)
      ? running : null;
    ctx.stopStep();

    const step = stepped
      ? memberStep(shown!.document, ctx.document, listOf(shown!.positions), listOf(ctx.positions))
      : resume ? resume.step
      : carried && shown && left > FRAME_MS
        ? memberStep(shown.document, ctx.document, listOf(carried), listOf(ctx.positions))
        : null;
    if (step && stepped && shown) {
      useSelection.of(ctx.runtime).getState().reportStep({ from: shown.cursor, to: cursor, step: step.step });
    }
    ctx.shownRef.current = { document: ctx.document, positions: ctx.positions, cursor };
    // Two frames of one run are continuous across a change of cell: their marks are carried by name.
    if (stepped) ctx.continuousRef.current =
      JSON.stringify(shown!.document.lattice.matrix) === JSON.stringify(ctx.document.lattice.matrix) ||
      (shown!.document.selectionRun !== undefined && shown!.document.selectionRun === ctx.document.selectionRun);
    // A sequence is not stepped this way — its own playhead owns the
    // coordinates — and neither is a step nothing moved in, which is what a
    // scene a feature gave back is: the same atoms in the same
    // places, and a third of a second of animating that is a third of a second
    // of nothing.
    // As with packed trajectories below, interpolation is the first work given
    // up when the renderer misses the requested rate. The endpoint frames are
    // the data; spending scarce frames drawing between them would make the
    // sequence slower while preserving the optional part.
    const playbackState = usePlayback.of(ctx.runtime).getState();
    const keepingUp =
      !playbackState.playing ||
      playbackState.achieved === 0 ||
      playbackState.achieved >= playbackState.fps * 0.9;
    const sliding =
      step !== null &&
      step.step.rung !== "none" &&
      step.step.worst > 0 &&
      !sceneFrames(ctx.runtime) &&
      ctx.settings.transition === "morph" &&
      motionWanted() &&
      // A hand on the playhead is not a step taken by hand. Dragging the rail
      // across a set swaps the member under the pointer, and a slide started
      // here would spend the panel's whole duration crossing a gap the finger
      // has already left -- so a fast drag queues one morph per member and the
      // picture arrives somewhere behind the hand and stays there. While the
      // rail is held, a member swap is a cut; `FrameRail.release()` leaves no
      // preview on this path, so letting go re-animates nothing and the member
      // the hand chose simply stands.
      !railIsDragged(ctx.runtime) &&
      keepingUp;
    // A step taken by hand is given the whole duration. One picked up from a
    // rebuild is given what is left of the duration the first one started with,
    // so a search landing half way through does not restart the slide.
    const spend = stepped ? ctx.stepDuration() : Math.max(1, left);

    // The same structure drawn again fades the atoms it gains and loses; a step
    // onto another member has its own animation, and a playing run cuts.
    const previous = ctx.sceneRef.current;
    const fades = ctx.fadesRef.current;
    const fadeBegan = performance.now();
    // A box under the hand shows its surroundings coming in instead (`showAround`).
    // A cut never fades: what it takes away stands over other atoms, where fog
    // is a dark disc, so a changed cut, or a frame stepped with one on, cuts.
    const cutNow = { cut: JSON.stringify(ctx.settings.cut), frame: playbackState.index };
    const cutMoved = cutNow.cut !== ctx.builtCutRef.current.cut || (ctx.settings.cut !== null && cutNow.frame !== ctx.builtCutRef.current.frame);
    ctx.builtCutRef.current = cutNow;
    // Past the points path's threshold the scene is drawn from its columns, and nothing of the WebGL scene is built
    // (`viewer/points/`); a scene the path cannot draw is built as before, its reasons said by name.
    const runStream = sceneFrames(ctx.runtime)?.stream ?? null;
    const refusals = pastThreshold(ctx.document)
      ? pointsRefusals(ctx.document, ctx.settings, { refusal: viewer.pointsRefusal, frames: Boolean(sceneFrames(ctx.runtime)), packed: Boolean(runStream?.offThread) })
      : null;
    pointsWereRefused(refusals);
    const drawsPoints = refusals !== null && refusals.length === 0;
    const fading = previous !== null && !drawsPoints && !stepped && !playbackState.playing && motionWanted() && !cutMoved &&
      !useScene.of(ctx.runtime).getState().boxMoving && atomCount(previous.groups) <= FADE_MOST_ATOMS;
    for (const [tag, arriving] of fades.arriving) {
      if (!fading || fadeBegan - arriving.began >= FADE_MS) fades.arriving.delete(tag);
    }
    if (!fading) ctx.endLeaving(viewer);
    const own = (groups: readonly DrawnGroup[]) => groups.filter((group) => !group.around && !group.travels);
    const before = fading ? drawnKeys(own(previous.groups)) : null;
    const tag = `arriving${++fades.count}`;
    const tagOf = (entry: Parameters<typeof entryKey>[0]) => {
      if (entry.around !== undefined) return undefined;
      const key = entryKey(entry);
      if (!before!.has(key)) return tag;
      for (const [name, arriving] of fades.arriving) if (arriving.keys.has(key)) return name;
      return undefined;
    };

    ctx.unplanRef.current?.();
    retire(ctx.sceneRef.current);
    if (ctx.sceneRef.current) viewer.subject.remove(ctx.sceneRef.current.root);
    retire(ctx.texturesRef.current);
    const streamed = sceneFrames(ctx.runtime)?.stream;
    // A points scene holds position frames only for a played run, which binds packed frames into them (`points/frames.ts`).
    const playsPoints = drawsPoints && Boolean(runStream);
    const initial = !drawsPoints && openingPrepared && ctx.positions.column === sitesOf(ctx.document).coordinates()
      ? openingPrepared.data.geometry.referencePositions : undefined;
    if (initial) delete openingPrepared!.data.geometry.referencePositions;
    const textures = texturesFor(drawsPoints && !playsPoints ? 1 : sitesOf(ctx.document).length, viewer.sendSlice,
      streamed?.offThread ? { tileOf: streamed.tileOf, groupSites: streamed.groupSites, tiles: streamed.tiles,
        keepPacked: playsPoints } : undefined,
      initial ? { data: initial, boxes: openingPrepared!.data.geometry.referenceBounds } : !drawsPoints && !streamed && ctx.positions.column ? { column: ctx.positions.column } : undefined);
    textures.onSwap((from, to) => rebindUnder(viewer.subject, from, to));
    ctx.texturesRef.current = textures;

    const placed = placedDocument(ctx.document, ctx.settings, ctx.runtime);
    const shared = {
      lightFloor: lightFloorFor(ctx.settings.rendering),
      lightDirection: lightDirectionFor(ctx.settings.light),
    };
    const sequencing = performance.now();
    const runFrames = openingPrepared ? undefined : sequenceFrames(ctx.settings, ctx.runtime);
    openingTimes(ctx.document).sequence = performance.now() - sequencing;
    // A cut plane cuts by the frame on screen; a still structure by its positions, a guest's pose included.
    const cutAt = !ctx.settings.cut ? undefined : (sceneFrames(ctx.runtime)?.count ?? 0) > 1
      ? frameCoordinates(usePlayback.of(ctx.runtime).getState().index, undefined, ctx.runtime) : ctx.positions;
    const travels = drawsPoints ? null : travelsOf(placed, ctx.settings);
    const drawnNow = () => drawnGroups(placed, ctx.settings, runFrames, cutAt, true);
    // While the box page is open the atoms around the box are drawn too, to be
    // shown as it moves (`viewer/fade.ts`).
    const facing = Boolean(useScene.of(ctx.runtime).getState().boxPage);
    // A played run's points are its sites where each frame puts them: the document itself, never a frame placed in the box.
    const scene = drawsPoints ? pointsScene(playsPoints ? ctx.document : placed, ctx.settings, drawnCells(placed.lattice, ctx.settings.repeat, ctx.settings.periodicOpacity),
      textures, playsPoints && runStream ? { tileOf: runStream.tileOf, groupSites: runStream.groupSites } : undefined) : buildScene(placed, ctx.settings, textures, shared, sceneFrames(ctx.runtime)?.stream?.tileOf, runFrames,
      before || facing
        ? () => {
            const drawn = drawnNow();
            if (atomCount(drawn.groups) > FADE_MOST_ATOMS) return drawn;
            let groups = drawn.groups;
            if (facing) {
              const { lower, upper } = drawnBox(drawn.cells, cellOrigin(ctx.settings));
              const toward = rotate(viewer.getView().slice(4, 8), [0, 0, 1], true);
              const around = keptEntries(planeOf(placed.lattice, ctx.settings, drawn.cells),
                aroundEntries(placed, sitesOf(placed).cartesians(), lower, upper, drawnKeys(groups), toward).filter(({ site }) => !travels?.has(site)),
                cutAt ?? sitesOf(placed).cartesians());
              groups = splitFading(groupedEntries(placed, [...groups.flatMap((group) => group.entries), ...around]),
                (entry) => (entry.around !== undefined ? "around" : undefined), () => ({ around: true }));
            }
            return { ...drawn, groups: before ? splitFading(groups, tagOf) : groups };
          }
        : drawnNow, openingPrepared, travels);
    ctx.showAround(scene);
    /** The travelling bodies' copies where the frames `boxAt` tells of have them. */
    const settle = (boxAt: BoxAt, frame: number) => {
      const cutBy = travels && ctx.settings.cut ? frameCoordinates(frame, undefined, ctx.runtime) : undefined;
      if (travels?.settle(boxAt, usePicked.of(ctx.runtime).getState().atoms, cutBy && ((site) => cutBy[site]))) scene.restock();
    };
    // A fetched sequence asks first for the pieces the picture draws in detail.
    const fetched = sceneFrames(ctx.runtime)?.stream;
    if (fetched) {
      const stream = fetched;
      scene.detail.onPlan = (levels) => stream.want(levels);
    }
    ctx.sceneRef.current = scene;
    mark("scene");
    viewer.subject.add(scene.root);
    ctx.unplanRef.current = viewer.detail(scene.detail);
    if (before) {
      const keys = new Set<string>();
      for (const group of scene.groups) if (group.fade === tag) for (const entry of group.entries) keys.add(entryKey(entry));
      if (keys.size) fades.arriving.set(tag, { began: fadeBegan, keys });
      const leaving = leavingGroups(own(previous!.groups), drawnKeys(own(scene.groups)));
      if (leaving.length) {
        const layer = buildScene(placed, ctx.settings, textures, shared, undefined, undefined,
          () => ({ groups: leaving, cells: scene.cells }));
        viewer.subject.add(layer.root);
        fades.leaving.push({ layer, began: fadeBegan, undetail: viewer.detail(layer.detail) });
      }
      ctx.runFades(viewer);
    }
    ctx.cellsRef.current = scene.cells;
    if (!drawsPoints && !initial) ctx.holdPositions(ctx.positions);
    // A slide onto this member reaches back to where it starts.
    const starts = sliding && step ? boxOfSites((site) => step.from[site]) : undefined, stands = boxOfSites((site) => ctx.positions.at(site)!);
    settle((body, box) => { stands(body, box); starts?.(body, box); }, usePlayback.of(ctx.runtime).getState().index);
    ctx.positionsRef.current = ctx.positions;

    retire(ctx.frameRef.current);
    if (ctx.frameRef.current) viewer.subject.remove(ctx.frameRef.current.root);
    ctx.frameRef.current = ctx.boxFrame(placed, ctx.settings, ctx.boxPage || ctx.cutPage, scene.cells, ctx.positions, textures);
    viewer.subject.add(ctx.frameRef.current.root);
    retire(ctx.sheetRef.current);
    if (ctx.sheetRef.current) viewer.subject.remove(ctx.sheetRef.current.root);
    ctx.sheetRef.current = ctx.cutSheet(placed, ctx.settings, scene.cells, textures);
    viewer.subject.add(ctx.sheetRef.current.root);

    retire(ctx.hullRef.current);
    if (ctx.hullRef.current) viewer.subject.remove(ctx.hullRef.current.root);
    ctx.hullRef.current = hullLayer(
      [...hullMeshes(placed, ctx.settings, scene.cells, (symbol) =>
        muted(elementHex(symbol), ctx.settings.saturation),
      ), ...shapeMeshes(placed)],
      ctx.sharedUniforms(textures, ctx.settings),
      stageRegions(ctx, viewer, placed, ctx.layersOf(placed, ctx.settings)),
    );
    viewer.subject.add(ctx.hullRef.current.root);
    redrawVolume(ctx, viewer, placed, ctx.settings, scene.cells);

    // The step onto this member, started before anything is drawn. The marker
    // layer draws as it is built, and a frame taken from the landing positions
    // between the swap and the slide is exactly the cut the slide is here to
    // replace: the picture would arrive, and then arrive again more slowly.
    if (sliding && step) ctx.runStep(viewer, scene, textures, step, ctx.positions,
      resume?.duration ?? spend, resume?.began);

    // The first scene's programs are compiled before its first picture; see
    // `Viewer.compileThenDraw`. A rebuild after it finds them compiled.
    if (!ctx.compiledRef.current) {
      ctx.compiledRef.current = true;
      viewer.compileThenDraw(Boolean(openingPrepared));
    }

    ctx.drawMarks(true);

    const standing = ctx.playbackRef.current?.standing() ?? null;
    const handed = ctx.playbackRef.current?.handOver() ?? null;
    ctx.playbackRef.current?.dispose();
    holdPlayback(null, ctx.runtime);
    const frames = sceneFrames(ctx.runtime);
    const framed = framedBoxes(textures, streamed?.tileOf);
    // The curve's four weights, one object this scene's materials are handed.
    // It is this driver's own: every pane of a split runs in one document, and
    // a vector shared by all of them gave a pane redrawn for its camera alone
    // the weights the last pane to play had written, over its own textures.
    const curveWeights = new Vector4(0, 1, 0, 0);
    ctx.playbackRef.current = frames
      ? playbackFor(textures, frames, {
          // The tween reaches the layers standing among the atoms as well as
          // the atoms: a cross-boundary bond and a declined contact's dashes
          // both name the two sites they run between, so they follow the frame
          // rather than being left at the one the sequence started on.
          phase: (value) => {
            scene.uniform("phase", value);
            for (const layer of ctx.standingLayers()) layer.uniform("phase", value);
          },
          blended: (on) => {
            scene.blended(on);
            for (const layer of ctx.standingLayers()) layer.blended(on);
          },
          place: (from, to, phase) => {
            if (travels) settle(framed.boxAt(from, to), from);
            placeRegions(viewer, from, to, phase);
            const layer = ctx.marksRef.current;
            if (layer?.place(from, to, phase)) {
              ctx.tagsRef.current = layer.tags;
            }
          },
          // A followed track's markers are drawn from textures of their own,
          // bound to the frames the atoms are (gl/marker-layer.ts).
          bound: (slot, frame) => {
            framed.bound(slot, frame);
            poseOf(viewer).bound(slot, frame);
            regionsBound(viewer, frame);
            ctx.marksRef.current?.bound(slot, frame);
          },
          previewed: (preview) => usePlayback.of(ctx.runtime).setState({ preview }),
          solved: (slot, frames, weights) => {
            poseOf(viewer).solved(slot, frames, weights);
            ctx.marksRef.current?.solved(slot, frames, weights);
          },
          curve: (weights) => {
            poseOf(viewer).weigh(weights);
            const on = weights ? 1 : 0;
            if (weights) curveWeights.set(weights[0], weights[1], weights[2], weights[3]);
            for (const target of [scene, ...ctx.standingLayers()]) {
              target.uniform("curved", on);
              if (weights) target.uniform("weights", curveWeights);
            }
            // With `__CAVITAS_CURVE_PASS__`, the atoms' pose is written once into one texture and drawn as a still.
            const pass = viewer.curvePass(textures.shape);
            const posed = Boolean(weights && pass?.blend(textures.textures, weights));
            for (const target of [scene, ctx.frameRef.current, ctx.sheetRef.current, ctx.hullRef.current]) {
              if (!target || !pass) continue;
              target.uniform("positionsFrom", posed ? pass.posed : textures.from);
              if (posed) target.uniform("curved", 0);
              if (posed) target.uniform("phase", 0);
            }
          },
          present: (moved) => {
            if (typeof moved === "function") ctx.positionsRef.defer(moved);
            else ctx.positionsRef.current = moved;
            viewer.draw();
          },
        }, handed)
      : null;
    holdPlayback(ctx.playbackRef.current, ctx.runtime);
    // A piece of a fetched sequence arrived: the frame standing still is drawn
    // again with it, once an animation frame however many came in. A playing
    // sequence draws every frame anyway and takes it as it binds.
    ctx.unstreamRef.current?.();
    ctx.unstreamRef.current = null;
    if (frames?.stream && ctx.playbackRef.current) {
      let pending = 0;
      // A frame composed off the page's thread is drawn the same way once it comes back: a seek, a drag of the
      // rail or a rebuilt scene asked for it and drew nothing new meanwhile.
      const redraw = () => {
        if (pending || usePlayback.of(ctx.runtime).getState().playing) return;
        pending = window.requestAnimationFrame(() => {
          pending = 0;
          const playback = ctx.playbackRef.current;
          if (!playback || usePlayback.of(ctx.runtime).getState().playing) return;
          playback.invalidate();
          if (railIsDragged(ctx.runtime)) drawResting(playback, usePlayback.of(ctx.runtime).getState().index, ctx.runtime);
          else playback.draw(usePlayback.of(ctx.runtime).getState().index);
        });
      };
      const unarrive = frames.stream.onArrival(redraw);
      const uncompose = frames.stream.onComposed(redraw);
      ctx.unstreamRef.current = () => {
        unarrive();
        uncompose();
      };
    }

    // The framing every camera number is measured from, which is `Fit All` as
    // the scene now stands. Outside playback it is taken again whenever the
    // drawn atoms change, so a zoom of 1.00 goes on meaning the whole scene in
    // view: repeating the lattice three cells along b makes the scene larger,
    // and the readout says so instead of quietly rescaling what the number
    // refers to. A style
    // rebuild leaves the camera exactly where it was. A member step changes
    // only its translation by the difference between the two lattice centres,
    // so the cell frame stays registered while turn and zoom remain untouched.
    // The view is set several times on the way to the framing this rebuild
    // wants, and each of those would otherwise be a picture nobody sees.
    // A playing set deliberately keeps one camera and one camera home. Fitting
    // every arriving member only to restore the held view is an O(atoms) bounds
    // pass plus several camera writes per frame, and changing the home beneath
    // the same visible camera makes its fields appear to shift focus. Refresh
    // the home once, on stop, in the effect below.
    const fitting = performance.now();
    const preservePlaybackFrame = ctx.framedRef.current && stepped && playbackState.playing;
    if (preservePlaybackFrame && previousLatticeCentre) {
      // Playing, the camera and its home are kept, but the cell's centre is held still as it is when a frame is stepped
      // to at rest: a cell that breathes about its corner otherwise carried the whole structure with it, a wobble of
      // every atom at once on top of their own motion, and only while playing (user, 2026-11-07: "I can see structure
      // shaking"). A translation, so it costs nothing a frame.
      const nextLatticeCentre = latticeBlockCentre(
        ctx.document.lattice.matrix,
        scene.cells.map((cell) => cell.offset),
        cellOrigin(useScene.of(ctx.runtime).getState().settings),
      );
      viewer.silently(() => viewer.setView(viewHoldingPoint(viewer.getView(), previousLatticeCentre, nextLatticeCentre)));
    }
    if (!preservePlaybackFrame) {
      viewer.silently(() => {
        const held = ctx.framedRef.current ? viewer.getView() : null;
        ctx.fitScene(viewer, !held && ctx.document.camera?.fit === "central");
        const askedCamera = ctx.document.camera || openingCamera(ctx.runtime);
        ctx.homeRef.current = homeFrom(viewer.getView(), viewer.CAMERA_Z, viewer.getCanvas());
        if (held) {
          if (previousLatticeCentre) {
            const nextLatticeCentre = latticeBlockCentre(
              ctx.document.lattice.matrix,
              scene.cells.map((cell) => cell.offset),
              cellOrigin(useScene.of(ctx.runtime).getState().settings),
            );
            viewer.setView(viewHoldingPoint(held, previousLatticeCentre, nextLatticeCentre));
          } else viewer.setView(held);
        }
        // An opening camera is applied once, to the scene it was written for.
        // Re-applying it on every rebuild would drag the view back each time the
        // lattice was repeated a cell further.
        else if (askedCamera) {
          const asked = { ...HOME_FRAME, ...openingCamera(ctx.runtime), ...ctx.document.camera };
          const opening = viewFrom(asked, ctx.homeRef.current, viewer.CAMERA_Z);
          // `length_scale` sets the depth outright, from the canvas's height, in place of a zoom on the fitted framing:
          // an ångström is that many CSS pixels whatever the structure and the canvas.
          const scale = ctx.document.camera?.scale;
          if (scale) opening[3] = distanceForScale(scale, viewer.getCanvas().getBoundingClientRect().height);
          viewer.setView(opening);
          const direction = ctx.document.camera?.view;
          if (direction && !ctx.document.camera?.angles) setCameraPreset(viewer, direction);
        }
      });
    }
    ctx.framedRef.current = true;
    openingTimes(ctx.document).fit = performance.now() - fitting;
    if (!preservePlaybackFrame) ctx.reportCamera(viewer);
    const { asked } = useCamera.of(ctx.runtime).getState();
    if (asked) {
      useCamera.of(ctx.runtime).setState({ asked: null });
      currentViewerHandle(ctx.runtime)?.setCamera(asked);
    }
    // A sequence owns the coordinates outright, so the playhead is drawn rather
    // than the reference frame it was just built at. While the clock runs, the
    // new driver draws what the old one last drew, the same frames and phase:
    // landing the integer frame would snap the picture back at every boundary,
    // and leaving it to the next tick left the reference frame for any draw
    // before it, which a drag asks for in every linked pane. At rest the frame
    // is drawn as resting does, which keeps a split pane's held phase.
    if (ctx.playbackRef.current && !usePlayback.of(ctx.runtime).getState().playing) {
      drawResting(ctx.playbackRef.current, usePlayback.of(ctx.runtime).getState().index, ctx.runtime);
    } else if (ctx.playbackRef.current && standing) {
      drawStanding(ctx.playbackRef.current, standing);
    }
    ctx.requestDraw(viewer);
    useScene.of(ctx.runtime).setState({ rebuildMs: performance.now() - rebuildStarted });
    openingTimes(ctx.document).rebuild = performance.now() - rebuildStarted;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx.ready, ctx.document, ctx.atomsKey, ctx.restored]);
}
