import { expect, it, vi } from "vitest";
import { pyramidLevels } from "../src/viewer/gpu/drawer-targets";
import { fixedTargetsFor, surfaceOf } from "../src/viewer/gpu/drawer-present";
import { bindCacheFor } from "../src/viewer/gpu/bind-cache";
import type { FrameView, Item } from "../src/viewer/gpu/drawer-context";

const view = (extra: Partial<FrameView>): FrameView => ({ projection: {} as FrameView["projection"], width: 100, height: 60, background: [1, 1, 1, 1], ...extra });

it("lays the pyramid over the drawn rectangle, never more texels than over the whole target", () => {
  const whole = pyramidLevels(2160, 1290, true);
  const drawn = pyramidLevels(1080, 645, true);
  expect(whole.sizes[0]).toEqual([1080, 645]);
  expect(drawn.sizes[0]).toEqual([540, 323]);
  expect(drawn.sizes.at(-1)).toEqual([1, 1]);
  expect(drawn.total).toBeLessThanOrEqual(whole.total);
  expect(drawn.table[3]).toBe(drawn.sizes.length);
  expect(pyramidLevels(10, 10, false).sizes).toEqual([]);
});

it("draws a governed frame into targets of its canvas, unless its passes size their own", () => {
  const atoms = { kind: "atoms" } as Item;
  const density = { kind: "density" } as Item;
  expect(surfaceOf(view({ width: 50, height: 30, share: 0.5, surface: { width: 100, height: 60 } }))).toEqual([100, 60]);
  expect(surfaceOf(view({ tile: { left: 0, top: 0, width: 20, height: 10 }, surface: { width: 100, height: 60 } }))).toEqual([20, 10]);
  expect(surfaceOf(view({}))).toEqual([100, 60]);
  expect(fixedTargetsFor([atoms], view({ share: 0.5 }), false)).toBe(true);
  expect(fixedTargetsFor([atoms, density], view({ share: 0.5 }), false)).toBe(false);
  expect(fixedTargetsFor([atoms], view({ share: 0.5 }), true)).toBe(false);
});

it("makes a bind group once for the same layout and resources, again when one is replaced", () => {
  const createBindGroup = vi.fn((descriptor: unknown) => ({ descriptor }));
  const cache = bindCacheFor({ createBindGroup } as unknown as GPUDevice);
  const layout = {} as GPUBindGroupLayout;
  const buffer = (size: number) => ({ size, usage: 128 }) as unknown as GPUBuffer;
  const [a, b] = [buffer(16), buffer(32)];
  const first = cache.groupOf(layout, [a, { buffer: b, offset: 0, size: 16 }]);
  expect(cache.groupOf(layout, [a, { buffer: b, offset: 0, size: 16 }])).toBe(first);
  expect(createBindGroup).toHaveBeenCalledTimes(1);
  cache.groupOf(layout, [a, { buffer: b, offset: 256, size: 16 }]);
  cache.groupOf(layout, [buffer(16), { buffer: b, offset: 0, size: 16 }]);
  expect(createBindGroup).toHaveBeenCalledTimes(3);
  const entries = (createBindGroup.mock.calls[0][0] as { entries: { binding: number; resource: unknown }[] }).entries;
  expect(entries).toEqual([{ binding: 0, resource: { buffer: a } }, { binding: 1, resource: { buffer: b, offset: 0, size: 16 } }]);
  cache.clear();
  expect(cache.size).toBe(0);
});
