import { Regions } from "./regions";


import type { Drawer, DrawerContext } from "./drawer-context";
import { drawerSetup } from "./drawer-setup";
import { drawerResources } from "./drawer-resources";
import { drawerEncode } from "./drawer-encode";
import { drawerHandle } from "./drawer-handle";
export type { Item, FrameView, Timing, Drawer } from "./drawer-context";

export async function drawerFor(canvas: HTMLCanvasElement, redraw: () => void = () => undefined): Promise<Drawer | null> {
  const ctx = { canvas, redraw } as DrawerContext;
  const setup = await drawerSetup(ctx);
  if (!setup) return null;
  Object.defineProperties(ctx, setup);
  Object.defineProperties(ctx, drawerResources(ctx));
  Object.defineProperties(ctx, drawerEncode(ctx));
  ctx.regions = new Regions(ctx);
  ctx.density = null;
  return drawerHandle(ctx);
}
