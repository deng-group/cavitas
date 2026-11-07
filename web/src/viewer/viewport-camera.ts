

import { useScene } from "../state/store";

import { useCamera } from "../state/camera";

import { isPointsScene } from "./points/scene";
import { forEachPoint } from "./points/pick";

import { frameOf, bandShift, usableBand } from "./frame";

import { drawnMarkers } from "./shapes";

import { panBy } from "./pivot";

import { drawStyleFor } from "../lib/draw-style";

import { fitView, type Viewer } from "./gl/viewer";
import { viewForFit } from "./gl/viewer-fit";
import { preparedScene } from "./gl/prepared-scene";

import { atomRadius } from "./drawn";

import type { PointSet, SitePoints, Vec3 } from "../types";
import { sitesOf } from "../document/sites";
import { envelopeOf } from "../document/context";
import type { ViewportContext } from "./viewport-context";
import { flatten } from "./viewport-helpers";

export function cameraLogic(ctx: ViewportContext) {

  /**
   * Every atom the scene draws, and every shape placed by hand, as world points handed over one at a time.
   *
   * It is what a click is tested against to decide what the scene should turn
   * about, and what the depth cue measures a small scene's own thickness from.
   * It is walked from the drawn entries and the positions each time it is
   * asked rather than kept as a list: a point per drawn atom, for the life of
   * the scene, to answer a click at the time of the click.
   */
  const pointsOf = (withAround: () => boolean): PointSet => ({
    forEach(visit) {
      const scene = ctx.sceneRef.current;
      if (!scene) return;
      if (isPointsScene(scene)) return forEachPoint(scene.drawnPoints, visit, ctx.positionsRef.current);
      const sites = ctx.positionsRef.current;
      const point: Vec3 = [0, 0, 0];
      const around = withAround();
      const column = sites.column;
      // The surroundings a moving box shows are not part of the scene: nothing
      // turns about them or measures the depth from them.
      for (const group of scene.groups) if (!group.around || around) for (let entry = 0; entry < group.entries.length; entry += 1) {
        const { site, offset } = group.entries[entry];
        if (column) {
          if (site < 0 || site >= sites.length) continue;
          point[0] = column[site * 3] + offset[0];
          point[1] = column[site * 3 + 1] + offset[1];
          point[2] = column[site * 3 + 2] + offset[2];
        } else {
          const at = sites.at(site);
          if (!at) continue;
          point[0] = at[0] + offset[0];
          point[1] = at[1] + offset[1];
          point[2] = at[2] + offset[2];
        }
        visit(point);
      }
      for (const shape of useScene.of(ctx.runtime).getState().document.shapes ?? []) visit(shape.center);
    },
  });

  const worldPoints = pointsOf(() => false);

  /** What the camera may come no nearer than: every atom drawn, the box's surroundings while they are shown. */
  const reachPoints = pointsOf(() => ctx.aroundRef.current.value > 0);

  /**
   * One draw per animation frame, however many things asked for one.
   *
   * The markers are rebuilt inside that frame rather than on one of their own.
   * Waiting a frame to rebuild them and then asking for a draw put the rebuild
   * behind the draw it belonged to, so a strength that moves both the atoms and
   * the markers — a neighbouring cell's, say — cost two frames: one of the
   * lattice restyled with the old markers, then one of the markers.
   */
  const requestDraw = (viewer: Viewer, { markers = false }: { markers?: boolean } = {}): void => {
    if (markers) ctx.pendingRef.current = true;
    if (ctx.drawRef.current) return;
    ctx.drawRef.current = window.requestAnimationFrame(() => {
      ctx.drawRef.current = 0;
      if (ctx.pendingRef.current) {
        ctx.pendingRef.current = false;
        ctx.drawCavities();
      }
      viewer.draw();
    });
  };

  /**
   * Tell the panel where the camera now is.
   *
   * The numbers are only meaningful once the scene has been framed, because
   * every one of them is measured from that framing. Before then there is
   * nothing to report and the fields stay quiet rather than showing zeroes that
   * would mean something different a moment later.
   */
  const reportCamera = (viewer: Viewer): void => {
    const home = ctx.homeRef.current;
    if (!home) return;
    useCamera.of(ctx.runtime).getState().report(frameOf(viewer.getView(), home, viewer.CAMERA_Z));
  };

  /** Write the reference positions into the textures the shaders sample. */
  const holdPositions = (sites: SitePoints): void => {
    const textures = ctx.texturesRef.current;
    if (!textures) return;
    // The worker measured exactly these reference texels. A posed or fetched column needs its own bounds.
    const reference = !ctx.framedRef.current && sites.column && sites.column === sitesOf(ctx.document).coordinates()
      ? preparedScene(ctx.document, ctx.settings)?.data.geometry.referenceBounds : undefined;
    textures.solve(sites.column ?? flatten(sites), undefined, reference);
    textures.mixAt(0);
    ctx.sceneRef.current?.uniform("phase", 0);
    ctx.sceneRef.current?.uniform("curved", 0);
    for (const layer of ctx.standingLayers()) layer.uniform("curved", 0);
  };

  /**
   * Frame the whole scene, or only the cell under study.
   *
   * Everything drawn is fitted at the size it is drawn: the atoms at their own
   * radii, and the cavity markers as the bodies they are. A marker is two and a
   * half angstroms across against an atom's half, so a scene framed on the
   * atoms alone puts its markers off the edge of the canvas. Shapes placed by
   * hand are fitted as markers are.
   */
  const fitScene = (viewer: Viewer, centralOnly: boolean): void => {
    const scene = ctx.sceneRef.current;
    if (!scene) return;
    const { settings, document, cavityOverrides } = useScene.of(ctx.runtime).getState();
    const opening = !ctx.framedRef.current ? preparedScene(document, settings)?.data.fit : undefined;
    const measured = centralOnly ? opening?.central : opening?.all;
    if (measured) {
      const canvas = viewer.getCanvas(), band = usableBand(canvas);
      viewer.setView(viewForFit(viewer, measured, (band.to - band.from) / (canvas.clientHeight || 1)));
      const shift = bandShift(canvas);
      if (shift) viewer.setView(panBy(viewer, canvas, viewer.getView(), shift, 0));
      return;
    }
    const sites = ctx.positionsRef.current;
    const symbols = sitesOf(document);
    const context = document.periodicContext && envelopeOf(document.periodicContext);
    const markers = centralOnly ? [] : [
      ...drawnMarkers(document, settings, cavityOverrides, ctx.cellsRef.current),
      ...(document.shapes ?? []).map(({ center, radius }) => ({ center, radius })),
    ];
    const framed = scene.groups.filter((group) => !centralOnly || group.central || group.context);
    const corners = context ? 8 : 1;
    // A points scene is framed by the box its points stand in, every corner at the largest radius: its atoms are never listed.
    const box = isPointsScene(scene) ? scene.drawnPoints : null;
    const solids = new Float64Array(4 * (markers.length + (box ? 8 : 0) + corners * framed.reduce((sum, group) => sum + group.entries.length, 0)));
    let filled = 0;
    for (let corner = 0; box && corner < 8; corner += 1) {
      solids.set([(corner & 1 ? box.source.upper : box.source.lower)[0], (corner & 2 ? box.source.upper : box.source.lower)[1],
        (corner & 4 ? box.source.upper : box.source.lower)[2], box.looks.largest], filled);
      filled += 4;
    }
    for (const group of framed) {
      const { radii, scale, stick } = drawStyleFor(settings, document, group);
      // `atomRadius` builds a new string of the symbol on every call; an
      // element's radius is one number for the whole group.
      const radiusOf = new Map<string, number>();
      const entries = group.entries;
      for (let entry = 0; entry < entries.length; entry += 1) {
        const { site, offset } = entries[entry];
        const point = sites.at(site);
        if (!point) continue;
        const symbol = symbols.symbol(site);
        let radius = radiusOf.get(symbol);
        if (radius === undefined) radiusOf.set(symbol, (radius = atomRadius(symbol, radii, scale, stick)));
        const low = context ? context.low(site) : point;
        const high = context ? context.high(site) : point;
        for (let corner = 0; corner < corners; corner++) {
          solids[filled++] = (corner & 1 ? high : low)[0] + offset[0];
          solids[filled++] = (corner & 2 ? high : low)[1] + offset[1];
          solids[filled++] = (corner & 4 ? high : low)[2] + offset[2];
          solids[filled++] = radius;
        }
      }
    }
    for (const marker of markers) {
      solids.set(marker.center, filled);
      solids[filled + 3] = marker.radius;
      filled += 4;
    }
    const canvas = viewer.getCanvas();
    // Fitted to the band between the surfaces rather than to the canvas, then
    // moved into it. The surfaces are overlays by design, so a framing measured
    // against the whole canvas is a structure as wide as the window: centring it
    // afterwards only slides the parts that did not fit from one pane to the
    // other. What it has to fit inside is what a person can see.
    const band = usableBand(canvas);
    const aspect = (band.to - band.from) / (canvas.clientHeight || 1);
    const fitted = fitView(viewer, solids.subarray(0, filled), aspect);
    if (!fitted) return;
    viewer.setView(fitted);
    const shift = bandShift(canvas);
    if (shift) viewer.setView(panBy(viewer, canvas, viewer.getView(), shift, 0));
  };
return { pointsOf, worldPoints, reachPoints, requestDraw, reportCamera, holdPositions, fitScene };
}
