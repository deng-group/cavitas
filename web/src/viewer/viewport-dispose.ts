import type { DrawnScene } from "./gl/scene";
import type { ViewportContext } from "./viewport-context";

/** Release CPU references too: browser/React callbacks can outlive a detached viewport. */
export function releaseViewport(ctx: ViewportContext): void {
  ctx.unplanRef.current?.(); ctx.unplanRef.current = null;
  ctx.unstreamRef.current?.(); ctx.unstreamRef.current = null;
  ctx.playbackRef.current?.dispose(); ctx.playbackRef.current = null;
  ctx.cavityRef.current = null;
  ctx.frameRef.current = null;
  ctx.dashesRef.current = null;
  ctx.hullRef.current = null;
  ctx.volumeRef.current = null;
  ctx.sheetRef.current = null;
  ctx.markerRootRef.current = null;
  ctx.tagsRef.current = [];
  ctx.shownRef.current = null;
  ctx.runningStepRef.current = null;
  ctx.fadesRef.current.arriving.clear();
  ctx.fadesRef.current.leaving.length = 0;
  ctx.positionsRef.current = [];
  ctx.positions = [];
  ctx.worldPoints = [];
  ctx.reachPoints = [];
  const { version, title, lattice, repeat } = ctx.document;
  ctx.document = { version, title, lattice, repeat, sites: [], bonds: [], crossBonds: [],
    copies: [], cavities: [], guests: [], guestIndices: [], style: {} };
}

/** A disposed material must not retain a released scene through its uniform graph. */
export function releaseScene(scene: DrawnScene | null): void {
  if (!scene) return;
  scene.dispose();
  for (const material of scene.materials) {
    material.uniforms = {};
    material.userData = {};
  }
}
