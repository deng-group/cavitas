import type { Detail, DetailContext } from "./detail-context";

export interface PreparedGeometry {
  siteBrickOf: Int32Array<ArrayBuffer> | Uint16Array<ArrayBuffer>;
  siteBricks: number;
  offsets: [number, number, number][];
  brickSite: number[];
  brickOffset: number[];
  brickAtoms: number[];
  brickReach: number[];
  /** Bounds measured from the reference's actual Float32 position texels, in site-brick order. */
  referenceBounds: Float32Array;
  /** Consumed by the first pane; the prepared document must not retain a replaced MD texture's buffer. */
  referencePositions?: Float32Array;
}
const contexts = new WeakMap<Detail, DetailContext>();
export function holdDetailContext(detail: Detail, ctx: DetailContext): void { contexts.set(detail, ctx); }
export function prepareGeometry(detail: Detail): PreparedGeometry {
  const ctx = contexts.get(detail)!;
  ctx.seal();
  ctx.measureSlot(1);
  const { siteBrickOf, siteBricks, offsets, brickSite, brickOffset, brickAtoms, brickReach } = ctx;
  return { siteBrickOf, siteBricks, offsets, brickSite, brickOffset, brickAtoms, brickReach,
    referenceBounds: ctx.slotBounds[1], referencePositions: ctx.positions.data[1] };
}
