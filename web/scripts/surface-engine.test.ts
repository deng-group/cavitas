import { beforeAll, describe, expect, it } from "vitest";
import { SurfaceEngine, type SurfaceField } from "../src/viewer/gpu/surface-engine";
import { residentPyramid } from "../src/viewer/gpu/surface-pyramid";

beforeAll(() => {
  Object.assign(globalThis, { GPUTextureUsage: { COPY_DST: 1, TEXTURE_BINDING: 2, RENDER_ATTACHMENT: 4, STORAGE_BINDING: 8 } });
});
function device() {
  const textures: { destroyCount: number; createView(): object; destroy(): void }[] = [];
  let writes = 0, binds = 0;
  let limitReads = 0;
  const gpu = {
    get limits() { limitReads++; return { maxTextureDimension3D: 2048, maxTextureDimension2D: 8192 }; },
    createSampler: () => ({}),
    createTexture: () => {
      const texture = { destroyCount: 0, createView: () => ({}), destroy() { this.destroyCount++; } };
      textures.push(texture); return texture;
    },
    createBindGroup: () => { binds++; return {}; },
    queue: { writeTexture: () => { writes++; } },
  } as unknown as GPUDevice;
  return { engine: new SurfaceEngine(gpu), textures, limitReads: () => limitReads, count: () => ({ textures: textures.length, writes, binds }) };
}
function volume(): SurfaceField {
  const data = new Uint8Array(8 * 8 * 8 * 4);
  return { key: data, data, size: [8, 8, 8], volume: true, extrema: "scalar", version: 1, name: "test field" };
}

describe("surface engine residency and output contract", () => {
  it("reuses an immutable descriptor without repeating device-limit queries", () => {
    const { engine, limitReads } = device(), source = volume();
    const first = engine.field(source);
    for (let pose = 0; pose < 25; pose++) expect(engine.field(source)).toBe(first);
    expect(limitReads()).toBe(1);
    expect(engine.field({ ...source })).toBe(first);
    expect(limitReads()).toBe(2);
    engine.dispose();
  });
  it("reserves a pyramid level only once selected, then ledgers and retains it with every level before it across camera changes", () => {
    const { engine, count, textures } = device(), source = volume(), keys = new Set<object>();
    const finest = residentPyramid(engine, source, "region", keys, 0);
    expect(finest.size).toEqual([8, 8, 8]);
    expect(Object.keys(engine.held()).filter(name => name.startsWith("test field"))).toEqual(["test field level 0"]);
    const levels = [0, 1, 2, 3].map(level => residentPyramid(engine, source, "region", keys, level)), before = count();
    expect(levels.map(l => l.size)).toEqual([[8, 8, 8], [4, 4, 4], [2, 2, 2], [1, 1, 1]]);
    expect(levels.map(l => engine.held()[`test field level ${l.level}`])).toEqual([2048, 256, 32, 4]);
    expect(residentPyramid(engine, source, "region", keys, 9).size).toEqual([1, 1, 1]);
    for (let i = 0; i < 25; i++) {
      residentPyramid(engine, source, "region", keys, i % 4);
      engine.retain(keys, new Set());
    }
    expect(count()).toEqual(before);
    const firstView = levels[0].view;
    engine.retain(new Set(), new Set());
    expect(residentPyramid(engine, source, "region", keys, 0).view).not.toBe(firstView);
    engine.dispose();
    expect(textures.every(t => t.destroyCount === 1)).toBe(true);
  });
  it("refuses texture capacity before allocating any partial field", () => {
    const { engine, count } = device();
    expect(() => engine.field({ ...volume(), size: [2049, 1, 1] })).toThrow(/texture capacity/);
    expect(count().textures).toBe(0);
  });
  it("holds float cell opacities once and refuses incompatible field layouts", () => {
    const { engine, count } = device(), data = new Float32Array([1, .4]);
    const source: SurfaceField = {key:data,data,format:"r32float",size:[2,1,1],volume:true,extrema:"none",version:1,name:"opacity"};
    const first=engine.field(source), before=count();
    expect(engine.field(source)).toBe(first);expect(count()).toEqual(before);
    expect(engine.held()).toEqual({opacity:8,"surface bricks":0});
    expect(()=>engine.field({...source,extrema:"scalar"})).toThrow("without extrema");
    expect(()=>engine.field({...source,size:[3,1,1]})).toThrow("byte length");
  });
  it("shares one borrowed field and its conservative bricks across consumers", () => {
    const { engine, count } = device(), source = volume();
    const a = engine.field(source), before = count();
    expect(engine.field({ ...source, version: 200 })).toBe(a);
    expect(count()).toEqual(before);
    expect(engine.held()).toEqual({ "test field": 2048, "surface bricks": 1 });
    expect(engine.uploaded).toBe(2049);
  });
  it("updates a palette without reallocating it and retains volumes across pane resizes", () => {
    const { engine, count } = device(), source = volume();
    engine.field(source);
    const palette = { ...source, key: {}, size: [2, 1, 1] as const, data: new Uint8Array(8), volume: false, extrema: "none" as const };
    const first = engine.field(palette), before = count();
    expect(engine.field({ ...palette, version: 2 })).toBe(first);
    expect(count()).toEqual({ ...before, writes: before.writes + 1 });
    engine.layer({}, 31, 17, true); engine.resize();
    const after = count(); engine.field(source);
    expect(count()).toEqual(after);
  });
  it("holds 8-byte fills and 10-byte labelled hits, with stable targets and bindings", () => {
    const { engine, count } = device(), key = {}, layout = {} as GPUBindGroupLayout;
    const layer = engine.layer(key, 256, 256, false);
    expect(engine.held()["surface hit layer"]).toBe(256 * 256 * 8);
    const buffer = {} as GPUBuffer;
    const entries = () => [{ binding: 0, resource: { buffer, size: 256 } }];
    const bind = engine.bind(key, layout, entries()), before = count();
    for (let pose = 0; pose < 25; pose++) {
      expect(engine.layer(key, 128, 192, false)).toBe(layer);
      expect(engine.bind(key, layout, entries())).toBe(bind);
    }
    expect(count()).toEqual(before);
    engine.layer(key, 256, 256, true);
    expect(engine.held()["surface hit layer"]).toBe(256 * 256 * 10);
    expect(engine.bind(key, layout, [{ binding: 0, resource: { buffer: {} as GPUBuffer, size: 256 } }])).not.toBe(bind);
  });
  it("releases retired fields, layers and every resource on disposal exactly once", () => {
    const { engine, textures } = device(), source = volume(), layer = {};
    engine.field(source); engine.layer(layer, 16, 16, true);
    engine.retain(new Set([source.key]), new Set());
    expect(textures.slice(2).every(t => t.destroyCount === 1)).toBe(true);
    engine.dispose(); engine.dispose();
    expect(textures.every(t => t.destroyCount === 1)).toBe(true);
    expect(engine.held()).toEqual({});
  });
});
