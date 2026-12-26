

import { sceneLayersFor } from "../state/scene-layers";

import { useScene } from "../state/store";

import { isPointsScene } from "./points/scene";

import { dashSites, pointsHomeOf } from "./points/dashes";

import { drawResting } from "./playback";
import { ease, motionWanted } from "./blend";
import { sceneFrames, usePlayback } from "../state/playback";

import { frameRows } from "./shapes";

import { lightDirectionFor, lightFloorFor } from "./shading";

import { type Viewer } from "./gl/viewer";
import { rideOf } from "./framework-ride";
import { poseOf } from "./frame-pose";

import { planeOf, planePolygon } from "./cut-plane";

import { type Positions } from "./gl/positions";
import { type DrawnScene } from "./gl/scene";

import { FADE_MS } from "./fade";
import { frameLayer, hullLayer, type ShapeLayer } from "./gl/shapes";

import type { Cell, SceneDocument, Settings, SitePoints, Vec3 } from "../types";

import type { ViewportContext } from "./viewport-context";
import { FRAME_MS, BOX_EDIT_COLOR, CUT_SHEET_OPACITY, retire } from "./viewport-helpers";

export function layersLogic(ctx: ViewportContext) {

  /** Draw a scene's surroundings of the box as far out of the fog as they stand now: each row carries its own nearness. */
  const showAround = (scene: DrawnScene) => {
    const strength = ease(ctx.aroundRef.current.value);
    for (const group of scene.groups) {
      if (!group.around) continue;
      scene.shown(group.key, strength > 0);
      scene.veil(group.key, 1 - strength);
    }
  };

  /** Drop every layer of leaving atoms now. */
  const endLeaving = (viewer: Viewer) => {
    for (const { layer, undetail } of ctx.fadesRef.current.leaving) {
      undetail();
      viewer.subject.remove(layer.root);
      retire(layer);
    }
    ctx.fadesRef.current.leaving = [];
  };

  /** Ramp each arriving group up and each leaving layer down, an animation frame at a time, until all have landed. */
  const runFades = (viewer: Viewer) => {
    const fades = ctx.fadesRef.current;
    cancelAnimationFrame(fades.tick);
    const step = () => {
      fades.tick = 0;
      const now = performance.now();
      const scene = ctx.sceneRef.current;
      let busy = false;
      for (const group of scene?.groups ?? []) {
        if (!group.fade) continue;
        const arriving = fades.arriving.get(group.fade);
        const phase = arriving ? (now - arriving.began) / FADE_MS : 1;
        scene!.veil(group.key, 1 - ease(phase));
        busy ||= phase < 1;
      }
      for (const [tag, arriving] of fades.arriving) if (now - arriving.began >= FADE_MS) fades.arriving.delete(tag);
      fades.leaving = fades.leaving.filter(({ layer, began, undetail }) => {
        const phase = (now - began) / FADE_MS;
        if (phase >= 1) {
          undetail();
          viewer.subject.remove(layer.root);
          retire(layer);
          return false;
        }
        for (const group of layer.groups) layer.veil(group.key, ease(phase));
        busy = true;
        return true;
      });
      ctx.requestDraw(viewer);
      if (busy) fades.tick = requestAnimationFrame(step);
    };
    step();
  };

  const standingLayers = (): ShapeLayer[] => {
    const layers: ShapeLayer[] = [];
    if (ctx.frameRef.current) layers.push(ctx.frameRef.current);
    if (ctx.sheetRef.current) layers.push(ctx.sheetRef.current);
    if (ctx.hullRef.current) layers.push(ctx.hullRef.current);
    layers.push(...(ctx.marksRef.current?.layers ?? []));
    return layers;
  };

  /** What the features draw of `document` under these settings (`state/scene-layers.ts`). */
  const layersOf = (document: SceneDocument, settings: Settings) =>
    sceneLayersFor(ctx.runtime).of({ document, settings });

  /** The far cells' volume baked again with the layers as they stand. */
  const drawFar = (document: SceneDocument, settings: Settings): void =>
    ctx.sceneRef.current?.farLayers(document, settings, layersOf(document, settings).map(({ layer }) => layer));

  /**
   * Redraw the scene layers' marks, keeping every one whose look did not change.
   *
   * The state is read at the moment of the draw rather than closed over: the
   * draw can be a frame late, and a slider being dragged has moved on by then.
   */
  const drawMarks = (rebuild = false): void => {
    const marks = ctx.marksRef.current;
    const textures = ctx.texturesRef.current;
    if (!marks || !textures) return;
    const { document, settings } = useScene.of(ctx.runtime).getState();
    const now = performance.now();
    const remaining = ctx.landsRef.current - now;
    marks.update(layersOf(document, settings), { document, settings, cells: ctx.cellsRef.current }, sharedUniforms(textures, settings), {
      now,
      duration: motionWanted() && settings.transition === "morph"
        ? remaining > FRAME_MS ? remaining : ctx.stepDuration() : 0,
      continuous: ctx.continuousRef.current,
      rebuild,
    }, (standsFor) => rideOf(document, sceneFrames(ctx.runtime), standsFor));
    ctx.tagsRef.current = marks.tags;
    drawFar(document, settings);
    // A track put on the card, or taken off it, holds none of the frames the
    // atoms have bound: every one is bound again, where the picture stands.
    const playback = ctx.playbackRef.current, changes = marks.takeCompanionChanges();
    if (changes.length && playback) {
      // A fetched run's textures are not written again, so the marks are told what they hold.
      if (sceneFrames(ctx.runtime)?.stream && ctx.viewerRef.current) for (const layer of changes) poseOf(ctx.viewerRef.current).replay(layer);
      playback.invalidate();
      if (!usePlayback.of(ctx.runtime).getState().playing) drawResting(playback, usePlayback.of(ctx.runtime).getState().index, ctx.runtime);
    }
    window.cancelAnimationFrame(ctx.markerRef.current);
    const tick = () => {
      const more = marks.tick(performance.now());
      ctx.tagsRef.current = marks.tags;
      ctx.requestDraw(ctx.viewerRef.current!);
      ctx.markerRef.current = more ? window.requestAnimationFrame(tick) : 0;
    };
    tick();
  };

  /** The uniforms every material in the scene is built with. */
  const sharedUniforms = (textures: Positions, { rendering, light }: Pick<Settings, "rendering" | "light">) => ({
    positionsBefore: textures.before,
    positionsFrom: textures.from,
    positionsTo: textures.to,
    positionsAfter: textures.after,
    positionsShape: textures.shape,
    lightFloor: lightFloorFor(rendering),
    lightDirection: lightDirectionFor(light),
  });

  /**
   * The cell edges and the bonds no single cell can close. While the Lattice box
   * or Cut plane page is open the box is always drawn, in `BOX_EDIT_COLOR`, so it
   * is plain what a drag moves; on the Cut plane page the plane's edge with it.
   */
  const boxFrame = (
    document: SceneDocument,
    settings: Settings,
    editing: boolean,
    cells: Cell[],
    positions: SitePoints,
    textures: Positions,
  ) => {
    const rows = frameRows(document, editing ? { ...settings, showUnitCell: true } : settings, cells, positions,
      isPointsScene(ctx.sceneRef.current) ? pointsHomeOf(document, settings, Boolean(sceneFrames(ctx.runtime)?.stream)) : undefined);
    // A move the atoms have not caught up with yet moves the box alone.
    const draft = useScene.of(ctx.runtime).getState().boxDraft;
    const edges = draft
      ? frameRows(document, { ...settings, showUnitCell: true, completeBondsAcrossFaces: false, showDeclinedBonds: false,
          window: { ...settings.window, offset: draft } }, cells, positions).edges
      : rows.edges;
    const polygon = sheetPolygon(document, settings, cells);
    const outline = polygon.map((start, index) => ({ start, end: polygon[(index + 1) % polygon.length], opacity: 1 }));
    ctx.dashesRef.current?.dispose();
    const dashes = isPointsScene(ctx.sceneRef.current) && rows.sticks.length ? dashSites(rows.sticks, textures, positions) : null;
    ctx.dashesRef.current = dashes;
    return frameLayer([...edges, ...outline], dashes?.sticks ?? rows.sticks, sharedUniforms(dashes?.positions ?? textures, settings),
      editing ? BOX_EDIT_COLOR : settings.cellColor, settings.cellWidth);
  };

  /** Where the plane crosses the box, while the Cut plane page is open: the plane under the hand, a draft included. */
  const sheetPolygon = (document: SceneDocument, settings: Settings, cells: Cell[]): Vec3[] => {
    const state = useScene.of(ctx.runtime).getState();
    if (!state.cutPage) return [];
    const plane = planeOf(document.lattice, { cut: state.cutDraft ?? settings.cut, window: settings.window }, cells);
    return plane ? planePolygon(plane) : [];
  };

  /** The plane as a see-through sheet in `BOX_EDIT_COLOR`, both faces, while the Cut plane page is open. */
  const cutSheet = (document: SceneDocument, settings: Settings, cells: Cell[], textures: Positions): ShapeLayer => {
    const polygon = sheetPolygon(document, settings, cells);
    const plane = polygon.length ? planeOf(document.lattice, { cut: useScene.of(ctx.runtime).getState().cutDraft ?? settings.cut, window: settings.window }, cells) : null;
    const triangles: number[] = [];
    const normals: number[] = [];
    for (let index = 1; index + 1 < polygon.length; index++) {
      for (const [corners, facing] of [[[0, index, index + 1], 1], [[0, index + 1, index], -1]] as const) {
        for (const corner of corners) {
          triangles.push(...polygon[corner]);
          normals.push(...plane!.normal.map((value) => value * facing));
        }
      }
    }
    return hullLayer(triangles.length
      ? [{ color: BOX_EDIT_COLOR, opacity: CUT_SHEET_OPACITY, positions: new Float32Array(triangles), normals: new Float32Array(normals) }]
      : [], sharedUniforms(textures, settings));
  };
return { showAround, endLeaving, runFades, standingLayers, layersOf, drawFar, drawMarks, sharedUniforms, boxFrame, sheetPolygon, cutSheet };
}
