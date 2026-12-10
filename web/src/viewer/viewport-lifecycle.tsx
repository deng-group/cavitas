import { releaseRegions } from "./region-stage";
import { releaseScene, releaseViewport } from "./viewport-dispose";
import { useEffect } from "react";
import { CavityLayer } from "./gl/cavity-layer";

import { Object3D } from "three";
import { useScene } from "../state/store";

import { useCamera } from "../state/camera";
import { add } from "../lib/math";

import { pickAtom, POINTER_REACH, TOUCH_REACH } from "./pick";

import { isPointsScene } from "./points/scene";
import { pickPoint } from "./points/pick";
import { POINTS_TILE } from "./points/frame";

import { usePicked } from "../state/picked";
import { setCameraPreset } from "./camera";
import { HOME_FRAME, homeFrom, viewFrom } from "./frame";
import type { CameraFrame } from "./frame";
import { attachControls } from "./controls";
import { attachScrollHint } from "./scroll-hint";
import { bandFor, rangeOf } from "./fog";
import { frontOf, largestRadius } from "./reach";
import { announceView, setViewerHandle } from "./handle";

import { ease } from "./blend";
import { framePresence, sceneFrames, usePlayback, whenExact } from "../state/playback";

import { framesInScene } from "../state/frame-list";

import { capturePng } from "./screenshot";
import { arrowLegend, markInk, markPlan, wantsCavities, type MarkPlan } from "./mark-scene";
import { pagePen, pictureLegend } from "./legend/legend";
import type { LegendReport } from "./handle";
import { cavitySpots } from "./cavity-text";
import { liveCovering } from "./covering-live";
import { drawnMarkers } from "./shapes";
import { carriesText, drawOverlay, overlayOf, planShownText, type ShownText } from "./live-text";
import { CalloutMemory } from "./live-callouts";
import { axesOverlay, boxMiddle, cellBounds } from "./axes-picture";
import { outlineColor, outlineWidth } from "./outline";
import { timed } from "../lib/present-profile";

import { rotate } from "./pivot";

import { viewerFor } from "./gl/viewer";
import { cellOrigin, fractionalOf } from "./origin";

import { cutTurner } from "./cut-turn";

import { opaqueCenter } from "./gl/scene";

import { soleCopies } from "./periodic-context";
import { atomCount, drawnBox } from "./fade";

import { applyFog } from "./gl/imposters";
import type { MarkFields, SceneDocument, Vec3 } from "../types";

import type { ViewportContext } from "./viewport-context";
import { stepFog, MEASURED_BY_BRICKS, boxMover, drawnAtoms, channelsOf, edgeGrip, edgeHoverCursor } from "./viewport-helpers";
import { EDGE_REACH_PX, EDGE_TOUCH_REACH_PX } from "./edge-repeat";
import { currentPlayback } from "./playback";
import { watchEngineLayers } from "./layers-adapter";
import { layersFor } from "../state/layers";
import { watchPanelAside } from "./panel-aside";

export function useViewportLifecycle(ctx: ViewportContext) {

  useEffect(() => {
    const host = ctx.hostRef.current;
    if (!host) return;
    // A remount would otherwise leave the previous canvas in place.
    host.replaceChildren();
    const viewer = viewerFor(host, ctx.runtime, { antialias: useScene.of(ctx.runtime).getState().document?.antialias !== false });
    ctx.viewerRef.current = viewer;
    const stopWatchingContext = viewer.whenRestored(() => ctx.setRestored((count) => count + 1));
    const stopAside = watchPanelAside(ctx.runtime, viewer);
    const opening =useScene.of(ctx.runtime).getState().settings;
    viewer.setBackgroundColor(opening.background, opening.showBackground ? 1 : 0);
    const markerRoot = new Object3D();
    ctx.markerRootRef.current = markerRoot;
    ctx.cavityRef.current = new CavityLayer(markerRoot);
    viewer.subject.add(markerRoot);
    const engineLayers = watchEngineLayers(ctx);

    // Everything that depends on the camera the frame is about to be drawn
    // with, solved inside the draw rather than in a callback after one: the
    // fog band is measured against the structure's own depth under the current
    // rotation, a badge stands off the camera-facing side of its marker, and
    // the contour is capped in pixels rather than in angstroms.
    let painted: MarkPlan | null = null;
    let paintedLegend: LegendReport | null = null;
    // The arrows, legends and text a script handed this page after it opened (`ViewerHandle.setMarks`), laid over
    // the document's own: a picture inks them and the live text layer shows their text, but they never reach the scene.
    let markFields: MarkFields = {};
    // The canvas the objects' text is drawn on over the scene (`live-text.ts`), made when there first is some.
    let textOverlay: HTMLCanvasElement | null = null;
    let shownText: ShownText[] = [];
    // Callouts keep their places between draws, and ask for a draw of their own to glide or to settle (`live-callouts.ts`).
    const calloutMemory = new CalloutMemory();
    let calloutTimer = 0;
    const marked = (document: SceneDocument): SceneDocument => ({ ...document, ...markFields });
    const legendNow = (across?: number) => {
      const { settings, document } = useScene.of(ctx.runtime).getState();
      const shown = marked(document);
      if (!shown.legend) return null;
      const { block, omitted, fit } = pictureLegend(shown, settings, currentMarks(across).marks, pagePen(settings.background));
      const report: LegendReport = { width: block?.width ?? 0, height: block?.height ?? 0, entries: block?.placed(0, 0) ?? [], omitted, ...(fit ? { fit } : {}) };
      return { block, report };
    };
    const currentMarks = (across?: number): MarkPlan => {
      const { document, settings, cavityOverrides } = useScene.of(ctx.runtime).getState();
      const shown = marked(document);
      const index = usePlayback.of(ctx.runtime).getState().index;
      return markPlan({
        across,
        viewer,
        document: shown,
        settings,
        groups: ctx.sceneRef.current?.groups ?? [],
        positions: ctx.positionsRef.current,
        frames: sceneFrames(ctx.runtime),
        index,
        cavities: wantsCavities(shown)
          ? cavitySpots(shown, settings, cavityOverrides, ctx.cellsRef.current, index, ctx.cavityRef.current?.shifts() ?? {})
          : [],
      });
    };
    /**
     * Stand the camera for `view` as the draw does (`spec/rendering/zoom.md`), and say how deep the drawn atoms reach.
     * A large scene's frame on screen is measured from its brick boxes alone, an exact draw from its atoms
     * (`spec/rendering/md60.md`).
     */
    const standFor = (view: number[], exact = true) => {
      const state = useScene.of(ctx.runtime).getState();
      const detail = ctx.sceneRef.current?.detail;
      // A large scene is measured from its bricks, which is what spares the
      // playback a pose on every display frame; a small one from its atoms.
      const bricks = detail && detail.atoms > MEASURED_BY_BRICKS ? (exact ? detail.depthRange : detail.boxRange) : null;
      const measured = timed(bricks ? "stand-bricks" : "stand-points", () => rangeOf(view, bricks ?? ctx.worldPoints));
      const reached = bricks || !(ctx.aroundRef.current.value > 0) ? measured : rangeOf(view, ctx.reachPoints);
      const groups = ctx.sceneRef.current?.groups ?? [];
      timed("stand-reach", () => viewer.reach(frontOf(reached, largestRadius(groups, state.settings, state.document))));
      return { state, measured, groups };
    };
    /** The text overlay planned and painted for this draw, when the document or a layer carries text. */
    const paintText = (state: ReturnType<ReturnType<typeof useScene.of>["getState"]>, groups: ReturnType<typeof standFor>["groups"]): void => {
      const shown = marked(state.document);
      textOverlay = overlayOf(host, textOverlay, carriesText(shown) || engineLayers.hasDecoration());
      if (textOverlay) {
        const index = usePlayback.of(ctx.runtime).getState().index;
        shownText = planShownText({
          viewer,
          document: shown,
          settings: state.settings,
          groups,
          positions: ctx.positionsRef.current,
          cavities: wantsCavities(shown)
            ? cavitySpots(shown, state.settings, state.cavityOverrides, ctx.cellsRef.current, index, ctx.cavityRef.current?.shifts() ?? {})
            : [],
          callouts: calloutMemory,
          now: performance.now(),
        });
        window.clearTimeout(calloutTimer);
        if (calloutMemory.again !== null) calloutTimer = window.setTimeout(() => viewer.invalidate(), calloutMemory.again);
        const extra = engineLayers.text(shownText);
        drawOverlay(textOverlay, host, shownText);
        const painter = textOverlay.getContext("2d")!, pixels = window.devicePixelRatio || 1;
        extra.paint(painter, pixels);
        const key = engineLayers.legend(); if (key) key.draw(painter, 12 * pixels, (host.clientHeight - key.height - 12) * pixels, pixels);
        shownText = [...shownText, ...extra.texts];
      }
    };
    const releaseHook = viewer.beforeDraw((view, exact) => {
      timed("hook-layers", () => {
        engineLayers.draw();
        ctx.dashesRef.current?.sync();
        ctx.hullRef.current?.order?.(viewer.three);
      });
      const { state, measured, groups } = timed("hook-stand", () => standFor(view, exact));
      // Atoms on their way out stand in a layer of their own, hazed and traced
      // as the scene is: fog left at its white default faded them to white.
      const drawnScenes = [ctx.sceneRef.current, ...ctx.fadesRef.current.leaving.map(({ layer }) => layer)];
      timed("hook-fog", () => {
        const band = bandFor(view, state.settings.fog, measured, viewer.CAMERA_Z, viewer.camera.standoff);
        const ground = channelsOf(state.settings.background);
        for (const scene of drawnScenes) scene?.fog(band, state.settings.background, state.settings.fog);
        for (const layer of ctx.standingLayers()) applyFog(layer.materials, band, ground);
      });
      timed("hook-text", () => paintText(state, groups));
      timed("hook-badges", () => {
        // Where a badge stands off its marker, how large it is and how hazed are
        // worked out on the card (gl/labels.ts); only its fading in is said here.
        const now = performance.now();
        for (const tag of ctx.tagsRef.current) tag.fade(tag.arrival?.(now) ?? 1);
        ctx.cavityRef.current?.layout(viewer.three, viewer.height());
      });
      timed("hook-outline", () => {
        for (const scene of drawnScenes) scene?.outline(state.settings.showOutline, outlineColor(state.settings.background), outlineWidth(viewer.perPixel()));
        // Read by WebGPU's effects stage (`gpu/screen-effects-view.ts`); WebGL draws no occlusion.
        viewer.three.userData.screenEffects = { ambientOcclusion: state.settings.ambientOcclusion };
      });
      // The contour is here because its width is capped in pixels and so
      // depends on the camera about to draw. The guest edge is not: its width
      // is a stated distance in angstrom, so it is written from an effect when
      // somebody moves it, and only re-asserted here because the two share a
      // material and the call above has just overwritten it.
      timed("hook-edge", () => {
        for (const scene of drawnScenes) scene?.guestEdge(state.settings.showGuestEdge, state.settings.guestEdgeThrough,
          state.settings.guestEdgeColor, state.settings.guestEdgeWidth);
      });
    });

    const scrollHint = attachScrollHint(host);
    const detach = attachControls(viewer, host, {
      onFogStep: (steps) => stepFog(steps, ctx.runtime),
      onScrollPassed: () => scrollHint.show(useScene.of(ctx.runtime).getState().settings.ctrlScroll),
      // Read at gesture time rather than captured: the drawn cells and the
      // guest poses both change while the viewer stays the same object.
      points: () => ctx.worldPoints,
      scroll: () => {
        const { plainScroll, scroll, ctrlScroll, altScroll } = useScene.of(ctx.runtime).getState().settings;
        return { plain: plainScroll, reading: scroll, ctrl: ctrlScroll, alt: altScroll };
      },
      rotateAbout: () => useScene.of(ctx.runtime).getState().settings.rotateAbout,
      twist: () => useScene.of(ctx.runtime).getState().settings.twist,
      moveBox: () => boxMover(ctx.runtime) ?? cutTurner(ctx.runtime, viewer.getView(), ctx.cellsRef.current),
      gripEdge: (x, y, touch) => edgeGrip(ctx.runtime, viewer, x, y, touch ? EDGE_TOUCH_REACH_PX : EDGE_REACH_PX),
      edgeCursor: (x, y) => edgeHoverCursor(ctx.runtime, viewer, x, y, EDGE_REACH_PX),
      picking: () => {
        const state = useScene.of(ctx.runtime).getState();
        return state.tab === "selection" && state.settings.panelOpen;
      },
      onPick: (x, y, additive, touch) => {
        const scene = ctx.sceneRef.current;
        if (!scene) return;
        const { settings, document: shown } = useScene.of(ctx.runtime).getState();
        const picked = usePicked.of(ctx.runtime).getState();
        if (isPointsScene(scene)) {
          picked.click(pickPoint(scene.drawnPoints, viewer, viewer.getCanvas(), x, y, touch ? TOUCH_REACH : POINTER_REACH, ctx.positionsRef.current),
            additive || picked.adding);
          return;
        }
        const present = framesInScene(ctx.runtime) ? framePresence(usePlayback.of(ctx.runtime).getState().index, ctx.runtime) : null;
        const drawn = drawnAtoms(scene, ctx.positionsRef.current, settings, shown, present);
        const index = pickAtom(viewer, viewer.getCanvas(), x, y, drawn.points, drawn.radii, touch ? TOUCH_REACH : POINTER_REACH);
        picked.click(index >= 0 ? drawn.atoms[index] : null, additive || picked.adding);
      },
    });
    // The viewer's one slot, owned here and handed on to every gizmo through
    // `announceView`. It is raised after every draw the view changed in, which
    // covers a drag, a wheel, a preset and a field alike.
    viewer.setViewChangeCallback((view: number[]) => {
      announceView(view, ctx.runtime);
      if (ctx.cameraRef.current) return;
      ctx.cameraRef.current = window.requestAnimationFrame(() => {
        ctx.cameraRef.current = 0;
        ctx.reportCamera(viewer);
      });
    });
    const moveCamera = (values: Partial<CameraFrame>) => {
      const home = ctx.homeRef.current;
      if (!home) return;
      const next = { ...useCamera.of(ctx.runtime).getState().frame, ...values };
      viewer.setView(viewFrom(next, home, viewer.CAMERA_Z));
      // Reported straight away as well as on the next frame: a field that
      // waited for the animation frame would read one step behind the arrow key
      // being held down in it.
      useCamera.of(ctx.runtime).getState().report(next);
      ctx.requestDraw(viewer);
    };
    setViewerHandle({
      viewer,
      host,
      screenshot: async (options) => {
        await whenExact(usePlayback.of(ctx.runtime));
        const standing = currentPlayback(ctx.runtime)?.standing();
        await layersFor(ctx.runtime).waitFrame(standing ? standing.from + (standing.to - standing.from) * standing.phase : usePlayback.of(ctx.runtime).getState().index);
        const { title, settings, document } = useScene.of(ctx.runtime).getState();
        const shown = marked(document);
        return capturePng(viewer, host, {
          title: settings.showTitle ? title : "",
          ground: settings.showBackground ? 1 : 0,
          fitScene: () => ctx.fitScene(viewer, false),
          margin: settings.imageMargin,
          overlay: axesOverlay(viewer, host, settings, shown),
          centre: settings.centerBox ? boxMiddle(viewer, settings, shown) : null,
          marks: (across) => {
            const plan = currentMarks(across);
            const ink = markInk(plan, settings);
            const legend = arrowLegend(plan, shown, settings);
            const extra = engineLayers.text([], across), key = engineLayers.legend();
            return {
              ink: (painter, pixels) => {
                ink?.(painter, pixels);
                extra.paint(painter, pixels);
                if (key) key.draw(painter, 12 * pixels, (viewer.height() - key.height - 12) * pixels, pixels);
                painted = plan;
              },
              legend,
              placed: (left, top) => {
                if (legend) painted = { ...plan, legend: { left, top, width: legend.width, height: legend.height, kinds: legend.kinds } };
              },
            };
          },
          legend: (across) => {
            const key = legendNow(across);
            return key && { block: key.block, drawn: () => { paintedLegend = key.report; } };
          },
          ...options,
          // A points scene's still is drawn tile by tile at its own resolution (`viewer/points/frame.ts` POINTS_TILE).
          ...(isPointsScene(ctx.sceneRef.current) ? { tileSize: Math.min(options?.tileSize ?? POINTS_TILE, POINTS_TILE) } : {}),
        });
      },
      legend: (which) => (which === "painted" ? paintedLegend : legendNow()?.report ?? null),
      preset: (preset) => {
        setCameraPreset(viewer, preset);
        ctx.requestDraw(viewer);
      },
      setCamera: moveCamera,
      cameraReady: () => ctx.homeRef.current !== null,
      cellBox: () => {
        const { settings, document } = useScene.of(ctx.runtime).getState();
        return cellBounds(viewer, settings, document);
      },
      setMarks: (marks) => {
        markFields = { ...marks };
        ctx.requestDraw(viewer);
      },
      shownText: () => shownText,
      covering: (target, options) => {
        // A view set since the last draw still stands the camera where the last view's front put it.
        standFor(viewer.getView());
        const { document, settings, cavityOverrides } = useScene.of(ctx.runtime).getState();
        return liveCovering(viewer, {
          document,
          settings,
          groups: ctx.sceneRef.current?.groups ?? [],
          positions: ctx.positionsRef.current,
          markers: drawnMarkers(document, settings, cavityOverrides, ctx.cellsRef.current),
        }, useCamera.of(ctx.runtime).getState().frame, target, options);
      },
      resetCamera: () => moveCamera(HOME_FRAME),
      camera: () => useCamera.of(ctx.runtime).getState().frame,
      home: () => ctx.homeRef.current,
      marks: () => currentMarks(),
      paintedMarks: () => painted,
      outlineFragments: () => {
        const drawnEntries = (ctx.sceneRef.current?.groups ?? []).filter((group) => !group.around).flatMap((group) => group.entries);
        return soleCopies(useScene.of(ctx.runtime).getState().document, drawnEntries).fragments;
      },
      fit: (centralOnly, keepCamera = false) => {
        const frame = useCamera.of(ctx.runtime).getState().frame;
        ctx.fitScene(viewer, centralOnly);
        if (keepCamera) {
          ctx.homeRef.current = homeFrom(viewer.getView(), viewer.CAMERA_Z, viewer.getCanvas());
          moveCamera(frame);
        }
        ctx.requestDraw(viewer);
      },
      rotationCenter: () =>
        ctx.sceneRef.current
          ? opaqueCenter(
              ctx.sceneRef.current.groups,
              ctx.positionsRef.current,
              useScene.of(ctx.runtime).getState().settings,
              useScene.of(ctx.runtime).getState().document,
            )
          : null,
      drawnPoints: () => {
        const listed: Vec3[] = [];
        ctx.worldPoints.forEach((point) => listed.push([point[0], point[1], point[2]]));
        return listed;
      },
      drawnShifts: () => ctx.cavityRef.current?.shifts() ?? {},
      fading: () => ({
        arriving: atomCount((ctx.sceneRef.current?.groups ?? []).filter((group) => group.fade && ctx.fadesRef.current.arriving.has(group.fade))),
        leaving: ctx.fadesRef.current.leaving.reduce((sum, { layer }) => sum + atomCount(layer.groups), 0),
        around: ease(ctx.aroundRef.current.value),
        aroundAtoms: atomCount((ctx.sceneRef.current?.groups ?? []).filter((group) => group.around)),
        aroundInFront: (() => {
          const { document, settings } = useScene.of(ctx.runtime).getState();
          const { lower, upper } = drawnBox(ctx.cellsRef.current, cellOrigin(settings));
          const toward = rotate(viewer.getView().slice(4, 8), [0, 0, 1], true);
          const inverse = document.lattice.inverse;
          const turned = [0, 1, 2].map((axis) => inverse[0][axis] * toward[0] + inverse[1][axis] * toward[1] + inverse[2][axis] * toward[2]);
          return (ctx.sceneRef.current?.groups ?? []).filter((group) => group.around).flatMap((group) => group.entries).filter((entry) => {
            const at = fractionalOf(inverse, add(ctx.positionsRef.current.at(entry.site)!, entry.offset));
            return [0, 1, 2].some((axis) => (turned[axis] > 0 && at[axis] > upper[axis] + 1e-9) || (turned[axis] < 0 && at[axis] < lower[axis] - 1e-9));
          }).length;
        })(),
        looks: [
          ...(ctx.sceneRef.current?.groups ?? []).flatMap((group) => {
            const kind = group.around ? "around" : group.fade && ctx.fadesRef.current.arriving.has(group.fade) ? "arriving" : null;
            const looks = kind && ctx.sceneRef.current!.looks(group.key);
            return looks ? [{ kind, ...looks }] : [];
          }),
          ...ctx.fadesRef.current.leaving.flatMap(({ layer }) =>
            layer.groups.flatMap((group) => { const looks = layer.looks(group.key); return looks ? [{ kind: "leaving", ...looks }] : []; })),
        ],
      }),
    }, ctx.runtime);
    viewer.resize();
    ctx.setReady(true);

    return () => {
      window.cancelAnimationFrame(ctx.cameraRef.current);
      window.cancelAnimationFrame(ctx.markerRef.current);
      ctx.cameraRef.current = 0;
      stopWatchingContext();
      stopAside();
      detach();
      scrollHint.dispose();
      releaseHook();
      window.clearTimeout(calloutTimer);
      engineLayers.dispose();
      setViewerHandle(null, ctx.runtime);
      useCamera.of(ctx.runtime).getState().forget();
      ctx.stopStep();
      ctx.cavityRef.current?.dispose();
      ctx.frameRef.current?.dispose();
      ctx.dashesRef.current?.dispose();
      ctx.hullRef.current?.dispose();
      releaseRegions(viewer);
      ctx.sheetRef.current?.dispose();
      cancelAnimationFrame(ctx.fadesRef.current.tick);
      for (const { layer } of ctx.fadesRef.current.leaving) releaseScene(layer);
      releaseScene(ctx.sceneRef.current);
      ctx.texturesRef.current?.dispose();
      viewer.dispose();
      ctx.viewerRef.current = null;
      ctx.sceneRef.current = null;
      ctx.texturesRef.current = null;
      releaseViewport(ctx);
    };
    // The viewer is created once; every later change is applied to it below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
