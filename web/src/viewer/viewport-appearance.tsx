import { useEffect } from "react";


import { homeFrom } from "./frame";

import { drawResting } from "./playback";

import { sceneFrames, usePlayback } from "../state/playback";

import { hullMeshes } from "./shapes";

import { drawnCells } from "../lib/cells";
import { elementHex } from "../lib/colors";

import { copyOpacity } from "../lib/draw-style";
import { muted } from "../lib/color";

import { groupOpacity } from "./drawn";

import { AROUND_FADE_MS } from "./fade";
import { cutPlaneOf, isPointsScene } from "./points/scene";
import { hullLayer } from "./gl/shapes";
import { stageRegions } from "./region-stage";
import { redrawVolume } from "./viewport-volume";
import { shapeMeshes } from "./placed-shapes";

import type { ViewportContext } from "./viewport-context";
import { retire, placedDocument } from "./viewport-helpers";

export function useViewportAppearance(ctx: ViewportContext) {

  // Playback keeps the opening camera home stable so neither the view nor the
  // camera fields churn per frame. Once it stops, measure the member where it
  // landed exactly once, preserve the visible view, and publish the resulting
  // reproducible camera numbers.
  useEffect(() => {
    const wasPlaying = ctx.wasPlayingRef.current;
    ctx.wasPlayingRef.current = ctx.playing;
    const viewer = ctx.viewerRef.current;
    if (!wasPlaying || ctx.playing || !ctx.ready || !viewer || !ctx.sceneRef.current) return;
    const held = viewer.getView();
    viewer.silently(() => {
      ctx.fitScene(viewer, false);
      ctx.homeRef.current = homeFrom(viewer.getView(), viewer.CAMERA_Z, viewer.getCanvas());
      viewer.setView(held);
    });
    ctx.reportCamera(viewer);
    ctx.requestDraw(viewer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx.ready, ctx.playing]);

  // The lattice box is edited on a still picture: opening its page stops the
  // playback, and play is held off until the page is left.
  useEffect(() => {
    if ((ctx.boxPage || ctx.cutPage) && ctx.playing) usePlayback.of(ctx.runtime).getState().setPlaying(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx.boxPage, ctx.cutPage, ctx.playing]);

  // The surroundings come in as a move starts and go as it rests, eased over
  // `AROUND_FADE_MS` rather than switched.
  useEffect(() => {
    const viewer = ctx.viewerRef.current;
    if (!ctx.ready || !viewer) return;
    const face = ctx.aroundRef.current;
    face.target = ctx.boxMoving ? 1 : 0;
    cancelAnimationFrame(face.tick);
    face.at = performance.now();
    const step = () => {
      const now = performance.now();
      const reach = (now - face.at) / AROUND_FADE_MS;
      face.at = now;
      face.value = face.target > face.value ? Math.min(face.target, face.value + reach) : Math.max(face.target, face.value - reach);
      if (ctx.sceneRef.current) ctx.showAround(ctx.sceneRef.current);
      ctx.requestDraw(viewer);
      face.tick = face.value === face.target ? 0 : requestAnimationFrame(step);
    };
    step();
    return () => cancelAnimationFrame(face.tick);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx.ready, ctx.boxMoving]);

  // Opacity: the same atoms, drawn fainter. One uniform per group.
  useEffect(() => {
    const viewer = ctx.viewerRef.current;
    const scene = ctx.sceneRef.current;
    if (!ctx.ready || !viewer || !scene) return;
    // The cells are rebuilt because a neighbouring cell's strength lives on
    // them, and the frame and the markers standing in them read it from here.
    ctx.cellsRef.current = drawnCells(ctx.document.lattice, ctx.settings.repeat, ctx.settings.periodicOpacity);
    // Through `groupOpacity` rather than spelled again here: the rule gained a
    // framework term, and a second copy of it would have kept the old one.
    for (const group of scene.groups) {
      scene.opacity(
        group.key,
        groupOpacity(ctx.settings, ctx.document, group),
      );
      // The edge's own strength, faded only by the cell its guest stands in.
      // Deliberately not by `guestOpacity`: the case the edge exists for is a
      // guest turned down so the walls show through it, and an edge that faded
      // with it would go at exactly the setting that needs it.
      //
      // A part carries its own opacity in its own spec, so all this owes such a
      // group is the periodic fade -- the same fade, so a named part in a
      // neighbouring cell recedes with the lattice exactly as a guest does, and
      // an atom looks the same wherever it is drawn.
      const periodic = copyOpacity(ctx.settings, ctx.document, group);
      scene.edgeOpacity(
        group.key,
        group.part === undefined ? ctx.settings.guestEdgeOpacity * periodic : periodic,
      );
    }
    ctx.showAround(scene);
    ctx.requestDraw(viewer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx.ready, ctx.opacityKey]);

  // A cut plane on a points scene is one uniform it reads every frame: move
  // it in place rather than paying the scene build again. A WebGL scene cuts
  // while it is built, so it takes the full rebuild path instead.
  useEffect(() => {
    const viewer = ctx.viewerRef.current;
    const scene = ctx.sceneRef.current;
    if (!ctx.ready || !viewer || !isPointsScene(scene) || !ctx.cellsRef.current.length) return;
    scene.cutPlane(cutPlaneOf(ctx.document.lattice, ctx.settings, ctx.cellsRef.current));
    ctx.requestDraw(viewer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx.ready, ctx.settings.cut]);

  // The frame: cell edges and the bonds no single cell can close.
  useEffect(() => {
    const viewer = ctx.viewerRef.current;
    const textures = ctx.texturesRef.current;
    if (!ctx.ready || !viewer || !textures || !ctx.cellsRef.current.length) return;
    retire(ctx.frameRef.current);
    if (ctx.frameRef.current) viewer.subject.remove(ctx.frameRef.current.root);
    ctx.frameRef.current = ctx.boxFrame(placedDocument(ctx.document, ctx.settings, ctx.runtime), ctx.settings, ctx.boxPage || ctx.cutPage, ctx.cellsRef.current, ctx.positionsRef.current, textures);
    viewer.subject.add(ctx.frameRef.current.root);
    retire(ctx.sheetRef.current);
    if (ctx.sheetRef.current) viewer.subject.remove(ctx.sheetRef.current.root);
    ctx.sheetRef.current = ctx.cutSheet(ctx.document, ctx.settings, ctx.cellsRef.current, textures);
    viewer.subject.add(ctx.sheetRef.current.root);
    ctx.requestDraw(viewer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx.ready, ctx.frameKey]);

  // The coordination polyhedra, which stand in the cells and not on the atoms:
  // a guest is never a node, so nothing here follows a pose.
  useEffect(() => {
    const viewer = ctx.viewerRef.current;
    const textures = ctx.texturesRef.current;
    if (!ctx.ready || !viewer || !textures || !ctx.cellsRef.current.length) return;
    retire(ctx.hullRef.current);
    if (ctx.hullRef.current) viewer.subject.remove(ctx.hullRef.current.root);
    const placed = placedDocument(ctx.document, ctx.settings, ctx.runtime);
    ctx.hullRef.current = hullLayer(
      [...(ctx.settings.showPolyhedra
        ? hullMeshes(placed, ctx.settings, ctx.cellsRef.current, (symbol) => muted(elementHex(symbol), ctx.settings.saturation))
        : []), ...shapeMeshes(placed)],
      ctx.sharedUniforms(textures, ctx.settings),
      stageRegions(ctx, viewer, placed),
    );
    viewer.subject.add(ctx.hullRef.current.root);
    // The far cells' volume carries the polyhedra too.
    ctx.sceneRef.current?.farCavities(placed, ctx.settings);
    ctx.requestDraw(viewer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx.ready, ctx.polyhedraKey]);

  // The density layer (`spec/rendering/volume-data.md`): a probability density over the cell, still while frames play.
  useEffect(() => {
    const viewer = ctx.viewerRef.current;
    if (!ctx.ready || !viewer || !ctx.cellsRef.current.length) return;
    redrawVolume(ctx, viewer, ctx.document, ctx.settings, ctx.cellsRef.current);
    ctx.requestDraw(viewer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx.ready, ctx.volumeKey, ctx.document.volume]);

  // Cavity markers and their badges, rebuilt inside the frame that draws them; the regions take the same per-cavity
  // changes (hidden, colour, opacity) and the cavity opacity, repainted in place.
  useEffect(() => {
    const viewer = ctx.viewerRef.current;
    if (!ctx.ready || !viewer || !ctx.cellsRef.current.length) return;
    stageRegions(ctx, viewer, placedDocument(ctx.document, ctx.settings, ctx.runtime));
    ctx.requestDraw(viewer, { markers: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx.ready, ctx.cavityKeys, ctx.document, ctx.searchFailed]);

  // Poses: the guest atoms alone, in every cell that draws a copy of them.
  //
  // A sequence owns the coordinates outright — the frames *are* the positions —
  // so this stands down when there is one rather than writing the reference
  // frame back over whatever is playing. A step between two members owns them
  // for as long as it lasts, for the same reason and with the same answer: a
  // new member is a new position list, so this runs in the same commit that
  // started the step, and writing the landing frame into both textures there
  // would leave the step to run with nothing to slide between.
  useEffect(() => {
    const viewer = ctx.viewerRef.current;
    if (!ctx.ready || !viewer || !ctx.sceneRef.current || sceneFrames(ctx.runtime) || ctx.stepRef.current) return;
    // Rebuild already installed this pose. Rewriting it here discarded the worker's known bounds and forced
    // a second million-site packing/measurement pass before the first picture.
    if (ctx.positionsRef.current === ctx.positions) return;
    ctx.holdPositions(ctx.positions);
    ctx.positionsRef.current = ctx.positions;
    ctx.requestDraw(viewer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx.ready, ctx.positions]);

  // A guest turned while a sequence is on screen.
  //
  // The pose was written into the sequence itself before this ran — each frame
  // by its own record, against that frame's own body — so there is nothing to compute here
  // and nothing to write into the textures by hand. What there is to do is say
  // that the frames the card is holding are out of date, and draw the one on
  // screen again out of the numbers that have just changed under it.
  useEffect(() => {
    const viewer = ctx.viewerRef.current;
    const playback = ctx.playbackRef.current;
    if (!ctx.ready || !viewer || !playback || !sceneFrames(ctx.runtime)) return;
    playback.invalidate();
    // While the clock runs the driver redraws on its own, out of the same
    // numbers; landing a frame here would fight it at every boundary.
    if (usePlayback.of(ctx.runtime).getState().playing) return;
    drawResting(playback, usePlayback.of(ctx.runtime).getState().index, ctx.runtime);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx.ready, ctx.poses, ctx.framePoses]);
}
