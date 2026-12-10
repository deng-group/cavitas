

import { useScene } from "../state/store";

import { useCamera } from "../state/camera";

import { isPointsScene } from "./points/scene";
import { forEachPoint } from "./points/pick";

import { frameOf, bandShift, usableBand } from "./frame";

import { canvasBox } from "./pivot";
import { panned } from "./gl/camera-math";

import type { Viewer } from "./gl/viewer";
import { viewForFit } from "./gl/viewer-fit";
import { cellFit } from "./fit-scene";
import { preparedScene } from "./gl/prepared-scene";

import type { PointSet, SitePoints, Vec3 } from "../types";
import { sitesOf } from "../document/sites";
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
   * One draw per animation frame, however many things asked for one: the viewer's own (`invalidate`), which a move
   * of the camera asks for as well, so a camera moved and a scene restyled in one frame are drawn once rather than
   * twice.
   *
   * The markers are rebuilt inside that draw, before it renders, rather than in a frame of their own. Waiting a frame
   * to rebuild them and then asking for a draw put the rebuild behind the draw it belonged to, so a strength that
   * moves both the atoms and the markers — a neighbouring cell's, say — cost two frames: one of the lattice restyled
   * with the old markers, then one of the markers.
   */
  const hooked = new WeakSet<Viewer>();
  const requestDraw = (viewer: Viewer, { markers = false }: { markers?: boolean } = {}): void => {
    if (markers) ctx.pendingRef.current = true;
    if (!hooked.has(viewer)) {
      hooked.add(viewer);
      viewer.beforeDraw(() => {
        if (!ctx.pendingRef.current) return;
        ctx.pendingRef.current = false;
        ctx.drawCavities();
      });
    }
    viewer.invalidate();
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
   * Frame the scene's cells, or only the central ones (`cellFit`): never what stands in them, so equal cells open at
   * one size and in one place in every pane.
   *
   * Fitted to the band between the surfaces rather than to the canvas, then moved into it. The surfaces are overlays
   * by design, so a framing measured against the whole canvas is a structure as wide as the window: centring it
   * afterwards only slides the parts that did not fit from one pane to the other. What it has to fit inside is what a
   * person can see.
   */
  const fitScene = (viewer: Viewer, centralOnly: boolean): void => {
    if (!ctx.sceneRef.current) return;
    const { settings, document } = useScene.of(ctx.runtime).getState();
    const canvas = viewer.getCanvas(), band = usableBand(canvas);
    viewer.setView(viewForFit(viewer, cellFit(document, settings, ctx.cellsRef.current, centralOnly), (band.to - band.from) / (canvas.clientHeight || 1)));
    // In the canvas's own pixels, not the lens's: the band is measured on the canvas before any move of the picture.
    const shift = bandShift(canvas);
    if (shift) viewer.setView(panned(viewer.getView(), shift, 0, canvasBox(canvas).height, viewer.camera.fov));
  };
return { pointsOf, worldPoints, reachPoints, requestDraw, reportCamera, holdPositions, fitScene };
}
