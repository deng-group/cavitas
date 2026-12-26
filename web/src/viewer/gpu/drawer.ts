import { Regions } from "./regions";


import { ANTIALIASED_SAMPLES, type Drawer, type DrawerContext } from "./drawer-context";
import { drawerSetup } from "./drawer-setup";
import { drawerResources } from "./drawer-resources";
import { drawerEncode } from "./drawer-encode";
import { drawerHandle } from "./drawer-handle";
import { drawerTargets } from "./drawer-targets";
import { drawerPresent } from "./drawer-present";
import { drawerEngine } from "./drawer-engine";
import { drawerUniforms } from "./drawer-uniforms";
import { screenEffectsFor } from "./screen-effects";
import { hullDrawsFor } from "./hull-cull";
import { ownShape } from "../../lib/own-shape";
import { atomLooksFor } from "./atom-looks";
export type { Item, FrameView, Timing, Drawer } from "./drawer-context";

export async function drawerFor(canvas: HTMLCanvasElement, redraw: () => void = () => undefined, antialias = true, patient = false): Promise<Drawer | null> {
  const restingSamples = antialias ? ANTIALIASED_SAMPLES : 1;
  const ctx = ownShape<DrawerContext>({ canvas, redraw, patient, restingSamples, samples: restingSamples });
  const setup = await drawerSetup(ctx);
  if (!setup) return null;
  Object.defineProperties(ctx, setup);
  Object.defineProperties(ctx, drawerResources(ctx));
  Object.defineProperties(ctx, drawerUniforms(ctx));
  ctx.looks = atomLooksFor(ctx);
  Object.defineProperties(ctx, await drawerEngine(ctx));
  Object.defineProperties(ctx, drawerTargets(ctx));
  Object.defineProperties(ctx, drawerPresent(ctx));
  Object.defineProperties(ctx, drawerEncode(ctx));
  ctx.regions = new Regions(ctx);
  ctx.effects = screenEffectsFor(ctx);
  ctx.hulls = hullDrawsFor(ctx);
  ctx.density = null;
  ctx.farVolume = null;
  ctx.pieces = null;
  ctx.numbers = null;
  return drawerHandle(ctx);
}
