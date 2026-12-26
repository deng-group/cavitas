import { densityRect, type DensityRect } from "./density-rect";
import { DensityPipelines } from "./density-pipelines";
import { densityState, nearOnly, sameDensityState } from "./density-state";
import { densityDetail } from "./density-detail";
import { densityBlocks } from "./density-blocks";
import { Matrix3, Matrix4 } from "three";
import type { DensityDrawing } from "../gl/density-adapter";
import { channels } from "../../lib/color";
import { densityBounds, levelRank, windowSpan } from "../volume";
import { SurfaceEngine, type ResidentField, type SurfaceProgram, type SurfaceTarget } from "./surface-engine";
import { DENSITY_PRODUCER } from "./shader-density";
import { LAYER_FIELD_PRODUCER } from "./shader-layer-field";
import { FarVolume } from "./far-volume";
import { htmlBoot } from "../../state/html-boot";
import { drawnSize, type DrawerContext, type FrameView, type Item } from "./drawer-context";

/** A surface marched whole: its sums, their rectangle and the frame size it was drawn at. */
interface Finished { key: object; sums: SurfaceTarget; rect: DensityRect; width: number; height: number }
interface Draw { uniform: GPUBuffer; producer: GPUBindGroup; key: object; offset: number; target?: SurfaceTarget; strength: number; program?: SurfaceProgram }

/** Density adapter: raw scalar residency, all-crossing weighted OIT and camera-facing hit outlines. */
/** The card time a frame marching a band aims at, ms (a frame at 60 a second), and how many bands the first guess cuts a march into. */
const BAND_MS = 16;
const FIRST_BANDS = 32;
/** The most bands a march is cut into, whatever its frames cost: a scene that alone takes a frame's time still fills in. */
const MOST_BANDS = 48;
/**
 * A card is judged on bands already cut to `MOST_BANDS`, by the fastest of at least two: whatever else shares the card (a
 * page still loading) only adds time. Taking this many times `BAND_MS` marks it slow where far cells can be read from the far
 * volume's medium; elsewhere taking `SLOW_BAND` times ends the bands, since the card's frame alone costs more than they save.
 * The first band of a march never counts: it carries the pipelines and uploads its state needed.
 */
const SLOW_CARD_BAND = 2.5;
const SLOW_BAND = 4;
/**
 * A band drawn over the kept scene (`replay`) costs the march alone, so it measures the march: one whose bands, two in a row,
 * put the whole march past this many ms marks the card slow. Such bands are cut as fine as `FEWEST_ALONE` rows.
 */
const SLOW_MARCH_MS = 500;
const FEWEST_ALONE = 4;
/** A scene that changed less than this many ms ago is moving: its surfaces are marched whole in each frame. */
const MOVING_MS = 250;
/** The share of the far medium's extinction a slow card's march lays in, matched by mean colour to the whole march's picture. */
const MEDIUM_IN_MARCH = 0.35;

export class DensitySurfaces {
  private readonly engine: SurfaceEngine;
  private readonly producerLayout: GPUBindGroupLayout;
  private readonly consumerLayout: GPUBindGroupLayout;
  private readonly program: SurfaceProgram;
  private layerProgram?: SurfaceProgram;
  private readonly contourProgram: SurfaceProgram;
  private readonly pipelines: DensityPipelines;
  private readonly cropUniform: GPUBuffer;
  private readonly lastUniform: GPUBuffer;
  private rect: DensityRect = [0, 0, 1, 1];
  private readonly draws: Draw[] = [];
  private active: Draw[] = [];
  private width = 1;
  private height = 1;
  private mode = "surface";
  private opaque!: SurfaceTarget;
  private sums!: SurfaceTarget;
  private readonly opaqueKey = {};
  private state: unknown[] | null = null;
  private drawn: unknown[] | null = null;
  private reuse = false;
  /** The sums are written into these by turns while a finished surface stands under the next (`under`). */
  private readonly sumsKeys = [{}, {}];
  private turn = 0;
  private sumsKey = this.sumsKeys[0];
  /** The last surface finished for the screen, and, while the next is marched in bands, the one its rows to come show. */
  private last: Finished | null = null;
  private under: Finished | null = null;
  /** Whether a surface was ever finished on this screen, and whether the march held is for it. */
  private shown = false;
  private forScreen = true;
  private changedAt = -Infinity;
  private share = 1;
  /**
   * A frame on screen at full size marches its density in bands of rows, one a frame, each sized so its frame takes
   * about `BAND_MS` on the card, so a heavy density does not hold the card for one long frame: the picture fills in over a
   * few frames and the page stays responsive. `done` rows are marched for the state held; `rows` is the next band's.
   */
  private banding = false;
  private done = 0;
  private rows = 0;
  private bandMs: number | null = null;
  private bandRows = 1;
  private bandsTimed = 0;
  private finestBands = 0;
  private finestMs = Infinity;
  /**
   * Set once band frames show this card too slow for the whole march at rest (`SLOW_CARD_BAND`): from then on a frame on
   * screen reads the far cells' density from the far volume's baked medium and marches the cell under study and its
   * neighbours alone. A picture, an export or a check marches whole. `window.__CAVITAS_SLOW_DENSITY__ = true`, read at
   * boot, starts so, for checks on a card fast enough not to.
   */
  private slow = htmlBoot("__CAVITAS_SLOW_DENSITY__") === true;
  private emptyMedium: GPUTexture | null = null;
  /**
   * A frame on screen at full size keeps its scene, resolved before the density is laid over it (`keep`, when `kept`), and the
   * bands after it are drawn alone over that copy (`replay`): the scene is not drawn again for each. A slow card's first
   * march reads the far cells from the medium (`roughKey`) and is laid whole at once; then the whole march is done in bands
   * alone (`refining`), each band laid over the rough picture's rows not yet marched, so the picture ends as the whole march's.
   */
  private keep: GPUTexture | null = null;
  private kept = false;
  private onScreen = false;
  private refining = false;
  private bandAlone = false;
  private slowBands = 0;
  /** Counts the marches begun: a band asked for by a march since given up (a motion begun) asks for no frame. */
  private marches = 0;
  private readonly roughKey = {};
  /** Whether the march held is a rough one, which `refining` follows on screen and a picture marches again whole. */
  private laidRough = false;
  private rough: SurfaceTarget | null = null;

  constructor(private readonly ctx: DrawerContext) {
    const d = ctx.device as GPUDevice;
    this.engine = new SurfaceEngine(d);
    const common: GPUBindGroupLayoutEntry[] = [
      { binding: 0, visibility: 3, buffer: {} }, { binding: 1, visibility: 3, buffer: { hasDynamicOffset: true } },
      { binding: 2, visibility: 2, buffer: {} },
    ];
    this.producerLayout = d.createBindGroupLayout({ entries: [...common,
      { binding: 3, visibility: 2, texture: { viewDimension: "3d", sampleType: "unfilterable-float" } },
      { binding: 4, visibility: 2, texture: { sampleType: "unfilterable-float" } },
      { binding: 12, visibility: 2, texture: { viewDimension: "3d", sampleType: "unfilterable-float" } },
      ...[5, 6].map(binding => ({ binding, visibility: 2, texture: { viewDimension: "3d" as const, sampleType: "unfilterable-float" as const } })),
    ] });
    this.consumerLayout = d.createBindGroupLayout({ entries: [...common,
      ...[3, 4, 5].map(binding => ({ binding, visibility: 2, texture: { sampleType: "unfilterable-float" as const } })),
    ] });
    this.program = { code: DENSITY_PRODUCER, layout: this.producerLayout, labels: false };
    this.contourProgram = { ...this.program, constants: { FIRST_HIT: 1 } };
    this.pipelines = new DensityPipelines(d, this.ctx.format, this.consumerLayout);
    this.cropUniform = d.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.lastUniform = d.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  }

  prepare(items: readonly Item[], view: FrameView, again = false): void {
    const state = densityState(this.ctx, items, view);
    const changed = !sameDensityState(this.state, state); this.state = state;
    const share = view.share ?? 1, now = performance.now();
    // The frame that brings a motion drawn smaller to rest is a resting one, whenever it comes.
    const rests = this.share < 1 && share >= 1, moving = now - this.changedAt < MOVING_MS && !rests;
    // What is drawn has changed, not only where it is seen from: its surface and its atoms are shown in one frame.
    let content = false;
    if (changed) {
      const drawn = densityState(this.ctx, items, view, false);
      content = !rests && !sameDensityState(this.drawn, drawn); this.drawn = drawn;
      this.refining = false; this.kept = false;
    }
    if (changed && view.progressive) { this.changedAt = now; this.share = share; }
    const same = !changed && !again;
    const height = Math.max(1, this.rect[3]);
    if (same && this.done >= height) {
      if (this.laidRough && view.progressive) { this.refining = true; this.prepare(items, view, true); return; }
      if (!this.laidRough) { this.reuse = true; return; }
    }
    this.reuse = false;
    if (same && !this.laidRough) {
      // A picture asked for mid-march finishes it in this frame.
      this.banding &&= Boolean(view.progressive);
      // The next band of the same march: a band height that would take about BAND_MS, from the last band's time.
      // A card whose frame alone takes several times the aim gains nothing from bands: each would pay that frame again, so
      // the rest of the march is done in the next frame.
      if (this.bandMs === null) return;
      const bandMs = this.bandMs; this.bandMs = null;
      this.bandsTimed += 1;
      if (this.bandsTimed === 1) return;
      if (this.bandAlone) {
        const projected = bandMs * height / this.bandRows;
        this.slowBands = projected > SLOW_MARCH_MS && !this.slow && Boolean(view.farLattice) ? this.slowBands + 1 : 0;
        if (this.slowBands >= 2) { this.slow = true; this.prepare(items, view, true); return; }
        this.rows = Math.max(FEWEST_ALONE, Math.min(height, Math.round(this.rows * Math.min(4, Math.max(0.25, BAND_MS / Math.max(bandMs, 0.5))))));
        return;
      }
      const fewest = Math.max(16, Math.ceil(height / MOST_BANDS)), cutFinest = this.bandRows <= fewest;
      if (cutFinest) { this.finestBands += 1; this.finestMs = Math.min(this.finestMs, bandMs); }
      const judged = this.finestBands >= 2;
      if (judged && this.finestMs > SLOW_CARD_BAND * BAND_MS && !this.slow && Boolean(view.farLattice)) {
        this.slow = true; this.prepare(items, view, true); return;
      }
      if (judged && this.finestMs > SLOW_BAND * BAND_MS) this.banding = false;
      // A band is timed a frame late, so a step is held to between a quarter and four times the band before it.
      this.rows = Math.max(fewest, Math.min(height, Math.round(this.rows * Math.min(4, Math.max(0.25, BAND_MS / Math.max(bandMs, 0.5))))));
      return;
    }
    // A slow card's rough march is laid whole: with far cells read from the medium it is cheap.
    const onScreen = Boolean(view.progressive) && (view.share ?? 1) >= 1;
    this.onScreen = onScreen;
    const roughly = this.laidRough = this.slow && onScreen && !this.refining && this.ctx.samples > 1;
    // A surface on screen never goes out for the next one: a moving or changed scene's is marched whole, and one seen from elsewhere comes in over the last.
    const finished = this.last ?? this.under;
    this.banding = onScreen && !roughly && (again || !moving && (finished ? !content : !this.shown));
    this.under = this.banding && !this.refining ? finished : null;
    if (this.under && this.under === this.last) this.turn = 1 - this.turn;
    this.last = null; this.forScreen = Boolean(view.progressive);
    this.done = 0; this.marches += 1;
    this.bandMs = null; this.bandsTimed = 0; this.finestBands = 0; this.finestMs = Infinity; this.slowBands = 0;
    const entries = items.filter(item => item.kind === "density").map(item => ({ item, detail: densityDetail(item, view) }));
    // The far cells' medium, where this card marches too slowly to march them at rest (`slow`).
    const far = roughly ? items.find(item => item.kind === "far-volume")?.farCells : undefined;
    if (far) this.ctx.farVolume ??= new FarVolume(this.ctx);
    const medium = far ?? null;
    [this.width, this.height] = drawnSize(view);
    this.rect = densityRect(items, view);
    this.rows = !this.banding ? Math.max(1, this.rect[3]) : this.refining ? 2 * FEWEST_ALONE : Math.max(16, Math.ceil(this.rect[3] / FIRST_BANDS));
    const cropWidth = Math.max(1, this.rect[2]), cropHeight = Math.max(1, this.rect[3]);
    this.ctx.device.queue.writeBuffer(this.cropUniform, 0, new Float32Array(this.rect));
    const sumsKey = this.sumsKey = roughly ? this.roughKey : this.sumsKeys[this.turn];
    const fields = new Set<object>(), layers = new Set<object>([this.opaqueKey, sumsKey, ...(this.under ? [this.under.key] : []), ...(this.slow ? [this.roughKey] : [])]);
    this.opaque = this.engine.target(this.opaqueKey, cropWidth, cropHeight, ["r32float"], "density opaque depth");
    this.sums = this.engine.target(sumsKey, cropWidth, cropHeight, ["rgba16float", "rgba16float"], "density accumulation");
    this.rough = this.refining ? this.engine.target(this.roughKey, cropWidth, cropHeight, ["rgba16float", "rgba16float"], "density accumulation") : null;
    this.active = [];
    for (const { item, detail } of entries) {
      const { place, style, mode, generic } = item.material.userData.density as DensityDrawing;
      this.mode = mode;
      const record = place.record, shape = detail.selected.shape;
      let field!: ResidentField, voxels!: ResidentField, bricks!: ResidentField;
      for (const level of detail.pyramid) {
        for (const source of level.sources) fields.add(source.key);
        const f = this.engine.field(level.sources[0]), v = this.engine.field(level.sources[1]), b = this.engine.field(level.sources[2]);
        if (level === detail.selected) { field = f; voxels = v; bricks = b; }
      }
      const fractions = record.surfaces!.map(s => s.fraction);
      const extra: GPUBindGroupEntry[] = [];
      if (generic) for (const [binding, source] of [[7, generic.labels], [8, generic.palette], [9, generic.secondary], [10, generic.labelsTo], [11, generic.paletteTo]] as const) {
        fields.add(source.key); extra.push({ binding, resource: this.engine.field(source).view });
      }
      for (const block of densityBlocks(place.cells, nearOnly(view))) for (let level = 0; level < fractions.length; level++) {
        const index = this.active.length;
        let draw = this.draws[index];
        if (!draw) {
          draw = { uniform: this.ctx.device.createBuffer({ size: 512, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }),
            key: {}, offset: 0 } as Draw;
          this.draws.push(draw);
        }
        draw.offset = items.indexOf(item) * 256; draw.strength = block.opacity * Math.min(block.centreShare, block.others);
        draw.program = generic ? this.forLayers() : this.program;
        const data = new Float32Array(128);
        const inverse = new Matrix4().copy(item.modelView).invert();
        const frac = new Matrix4().setFromMatrix3(new Matrix3().set(...place.lattice.inverse.flat() as [number,number,number,number,number,number,number,number,number]).transpose());
        data.set(inverse.elements); data.set(frac.elements, 16);
        data.set(new Matrix4().multiplyMatrices(frac, inverse).transpose().elements, 32);
        data.set(shape, 48); data[51] = generic?.level ?? record.surfaces![level].value;
        data[75] = generic?.mix ?? 0;
        data.set(detail.selected.origin, 52); data[55] = levelRank(level, fractions);
        const span = detail.selected.spans?.[level] ?? densityBounds(record, place.lattice.inverse)[level];
        const [low, high] = windowSpan(...span, place.origin);
        data.set(low, 56); data.set(high.map((value, axis) => value + block.span[axis] - 1), 72); data[59] = style.opacity * block.opacity;
        const plane = place.plane;
        if (plane) {
          data.set(plane.normal, 60);
          data[63] = plane.normal.reduce((sum, n, a) => sum + n * (plane.point[a] - block.offset[a]), 0);
          data[67] = 1;
        }
        data.set((channels(style.color) ?? [194, 37, 92]).map(c => c / 255), 64);
        // inverseView's origin is local to this repeated cell; group.modelView still describes the subject.
        inverse.elements[12] -= block.offset[0]; inverse.elements[13] -= block.offset[1]; inverse.elements[14] -= block.offset[2];
        data.set(inverse.elements); data.set(block.offset, 68); data[71] = block.opacity; data.set(this.rect, 76);
        // The cell under study's lower corner in the march's fractional coordinates: a cell's window starts at the box's origin.
        data.set(block.centre ? block.centre.map((index, axis) => place.origin[axis] + index) : [-1e6, -1e6, -1e6], 80);
        data[83] = block.others; data.set(block.span, 84); data[87] = block.centreShare;
        if (medium) { data[88] = level === 0 ? 1 : 2; data[89] = medium.voxels; data[90] = MEDIUM_IN_MARCH; }
        this.ctx.device.queue.writeBuffer(draw.uniform, 0, data);
        draw.producer = this.engine.bind(draw.key, draw.program.layout, [
          ...this.common(draw), { binding: 3, resource: field.view }, { binding: 4, resource: this.opaque.views[0] },
          { binding: 5, resource: voxels.view }, { binding: 6, resource: bricks.view },
          { binding: 12, resource: (medium ? this.ctx.farVolume!.medium(medium) : this.blankMedium()).createView() },
          ...extra,
        ]);
        if (mode === "contours") {
          layers.add(draw); draw.target = this.engine.layer(draw, cropWidth, cropHeight, false);
        }
        this.active.push(draw);
      }
    }
    while (this.draws.length > this.active.length) this.draws.pop()!.uniform.destroy();
    this.engine.retain(fields, layers);
    this.ctx.uploaded += this.engine.uploaded; this.engine.uploaded = 0;
  }

  private common(draw: Draw): GPUBindGroupEntry[] {
    return [{ binding: 0, resource: { buffer: this.ctx.frameBuffer } },
      { binding: 1, resource: { buffer: this.ctx.groupBuffer, size: 256 } }, { binding: 2, resource: { buffer: draw.uniform } }];
  }

  private forLayers(): SurfaceProgram {
    if (!this.layerProgram) {
      const base = [0, 1, 2].map(binding => ({ binding, visibility: binding === 2 ? 2 : 3,
        buffer: binding === 1 ? { hasDynamicOffset: true } : {} }));
      const entries: GPUBindGroupLayoutEntry[] = [...base,
        ...[3, 5, 6, 9, 12].map(binding => ({ binding, visibility: 2, texture: { viewDimension: "3d" as const, sampleType: "unfilterable-float" as const } })),
        ...[4, 8, 11].map(binding => ({ binding, visibility: 2, texture: { sampleType: "unfilterable-float" as const } })),
        ...[7, 10].map(binding => ({ binding, visibility: 2, texture: { viewDimension: "3d" as const, sampleType: "uint" as const } })),
      ];
      this.layerProgram = { code: LAYER_FIELD_PRODUCER, layout: this.ctx.device.createBindGroupLayout({ entries }), labels: false };
    }
    return this.layerProgram;
  }

  /** Snapshot before any translucent depth masks. No second structure draw and no density work when hidden. */
  snapshot(encoder: GPUCommandEncoder, depth: GPUTexture): void {
    if (this.reuse) return;
    const pass = encoder.beginRenderPass({ colorAttachments: this.opaque.attachments, timestampWrites: this.ctx.stampsFor("density-depth") });
    pass.setViewport(0, 0, Math.max(1, this.rect[2]), Math.max(1, this.rect[3]), 0, 1);
    pass.setScissorRect(0, 0, Math.max(1, this.rect[2]), Math.max(1, this.rect[3]));
    const copy = this.pipelines.depthCopy(this.ctx.samples);
    pass.setPipeline(copy.pipeline);
    pass.setBindGroup(0, this.ctx.device.createBindGroup({ layout: copy.layout,
      entries: [{ binding: 0, resource: depth.createView({ aspect: "depth-only" }) }, { binding: 1, resource: { buffer: this.cropUniform } }] }));
    pass.draw(3); pass.end();
  }

  surface(encoder: GPUCommandEncoder): void {
    if (!this.isContour) return;
    if (!this.reuse) this.active.forEach((draw, index) => {
      const interval = this.ctx.stampsFor("density-surface");
      const stamps = interval && (index === 0 || index === this.active.length - 1) ? { querySet: interval.querySet,
        ...(index === 0 ? { beginningOfPassWriteIndex: interval.beginningOfPassWriteIndex } : {}),
        ...(index === this.active.length - 1 ? { endOfPassWriteIndex: interval.endOfPassWriteIndex } : {}) } : undefined;
      this.engine.build(encoder, this.contourProgram, draw.target!, draw.producer, draw.offset, Math.max(1, this.rect[2]), Math.max(1, this.rect[3]), stamps);

    });
    this.done = Math.max(1, this.rect[3]);
  }

  contours(pass: GPURenderPassEncoder, depthFormat: GPUTextureFormat): void {
    if (!this.isContour || this.rect[2] <= 0 || this.rect[3] <= 0) return;
    const x = Math.max(0, this.rect[0]), y = Math.max(0, this.rect[1]);
    const width = Math.min(this.width, this.rect[0] + this.rect[2]) - x, height = Math.min(this.height, this.rect[1] + this.rect[3]) - y;
    if (width <= 0 || height <= 0) return;
    pass.setScissorRect(x, y, width, height);
    for (const draw of this.active) {
      pass.setPipeline(this.pipelines.outline(depthFormat, draw.strength >= 1, this.ctx.samples));
      pass.setBindGroup(0, this.ctx.device.createBindGroup({ layout: this.consumerLayout, entries: [...this.common(draw),
        { binding: 3, resource: draw.target!.views[0] }, { binding: 4, resource: draw.target!.views[1] }, { binding: 5, resource: this.opaque.views[0] }] }), [draw.offset]);
      pass.draw(3);
    }
  }

  /** The pipelines a frame at the samples being encoded would make, and no march: a scene's first drag finds them (`gpu/backend.ts`). */
  warm(depthFormat: GPUTextureFormat): void {
    if (this.isContour) for (const draw of this.active) this.pipelines.outline(depthFormat, draw.strength >= 1, this.ctx.samples);
    else { this.pipelines.depthCopy(this.ctx.samples); this.pipelines.composite(undefined, this.ctx.samples); }
  }

  /** The next band of the march, or the whole of what is left, into the sums; the frame after it asked for. */
  private march(encoder: GPUCommandEncoder, alone: boolean): void {
    const height = Math.max(1, this.rect[3]);
    const from = this.done, to = this.banding ? Math.min(height, from + this.rows) : height;
    this.active.forEach((draw, index) => {
      const interval = this.ctx.stampsFor("density-surface");
      const stamps = interval && (index === 0 || index === this.active.length - 1) ? { querySet: interval.querySet,
        ...(index === 0 ? { beginningOfPassWriteIndex: interval.beginningOfPassWriteIndex } : {}),
        ...(index === this.active.length - 1 ? { endOfPassWriteIndex: interval.endOfPassWriteIndex } : {}) } : undefined;
      this.engine.accumulate(encoder, draw.program ?? this.program, this.sums, draw.producer, draw.offset, Math.max(1, this.rect[2]), height,
        index === 0 && from === 0, stamps, [from, to]);
    });
    this.done = to;
    if (to >= height && this.forScreen) {
      this.last = { key: this.sumsKey, sums: this.sums, rect: this.rect, width: this.width, height: this.height };
      if (this.under) this.engine.release(this.under.key);
      this.shown = true; this.under = null;
    }
    if (this.banding && to < height) this.nextBand(to - from, alone);
    else if (this.laidRough) this.aloneAfter(this.marches);
  }

  finish(encoder: GPUCommandEncoder, colour: GPUTexture, resolve: GPUTextureView): void {
    if (this.isContour) return;
    if (!this.reuse && this.onScreen && this.ctx.samples > 1) {
      const pass = encoder.beginRenderPass({ label: "density kept scene", colorAttachments: [
        { view: colour.createView(), resolveTarget: this.keepFor().createView(), loadOp: "load", storeOp: "store" }] });
      pass.end();
      this.kept = true;
    }
    if (!this.reuse) this.march(encoder, false);
    const pass = encoder.beginRenderPass({ label: "density overlay", timestampWrites: this.ctx.stampsFor("density-overlay"), colorAttachments: [this.ctx.samples === 1
      ? { view: resolve, loadOp: "load", storeOp: "store" }
      : { view: colour.createView(), resolveTarget: resolve, loadOp: "load", storeOp: "discard" }] });
    this.compositeInto(pass);
    pass.end();
  }

  /**
   * A band drawn alone, over the scene kept from the last frame that drew it: whether it could be. The frame's other passes are
   * then left out, as nothing they draw has changed.
   */
  replay(encoder: GPUCommandEncoder, resolve: GPUTextureView): boolean {
    const keep = this.keep;
    if (!this.kept || !keep || this.reuse || this.isContour || !this.active.length || keep.width !== this.width || keep.height !== this.height) return false;
    this.march(encoder, true);
    const pass = encoder.beginRenderPass({ label: "density over kept scene", timestampWrites: this.ctx.stampsFor("density-overlay"),
      colorAttachments: [{ view: resolve, loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 0] }] });
    const copy = this.pipelines.keptCopy();
    pass.setPipeline(copy.pipeline);
    pass.setBindGroup(0, this.ctx.device.createBindGroup({ layout: copy.layout, entries: [{ binding: 0, resource: keep.createView() }] }));
    pass.draw(3);
    this.compositeInto(pass, undefined, 1);
    pass.end();
    return true;
  }

  /** The scene's copy, at the frame's size. */
  private keepFor(): GPUTexture {
    if (this.keep && (this.keep.width !== this.width || this.keep.height !== this.height)) { this.keep.destroy(); this.keep = null; }
    this.keep ??= this.ctx.device.createTexture({ label: "density kept scene", size: [this.width, this.height], format: this.ctx.format,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
    return this.keep!;
  }

  /** A retained overlay can share the scene's final MSAA resolve without another colour store/load. */
  compositeInto(pass: GPURenderPassEncoder, depth?: GPUTextureFormat, samples = this.ctx.samples): void {
    pass.setViewport(0, 0, this.width, this.height, 0, 1);
    const [x, y, width, height] = this.rect, draw = this.active[0];
    if (this.under && this.done < height) this.layLast(pass, this.under, Math.max(0, y + this.done), samples);
    if (!draw || width <= 0 || height <= 0) return;
    // While a slow card refines, the rows not yet marched again show the rough march's.
    const parts: [SurfaceTarget, number, number][] = this.refining && this.rough && this.done < height
      ? [[this.sums, 0, this.done], [this.rough, this.done, height]] : [[this.sums, 0, height]];
    pass.setPipeline(this.pipelines.composite(depth, samples));
    for (const [target, from, to] of parts) {
      if (to <= from) continue;
      pass.setScissorRect(x, y + from, width, to - from);
      pass.setBindGroup(0, this.ctx.device.createBindGroup({ layout: this.consumerLayout, entries: [...this.common(draw),
        { binding: 3, resource: target.views[0] }, { binding: 4, resource: target.views[1] }, { binding: 5, resource: this.opaque.views[0] }] }), [draw.offset]);
      pass.draw(3);
    }
  }

  /** The last finished surface, from row `from` of the picture down. */
  private layLast(pass: GPURenderPassEncoder, { sums, rect, width, height }: Finished, from: number, samples: number): void {
    if (from >= this.height) return;
    const { layout, pipeline } = this.pipelines.last(samples), { device } = this.ctx;
    device.queue.writeBuffer(this.lastUniform, 0, new Float32Array([...rect, width / this.width, height / this.height, 0, 0]));
    pass.setPipeline(pipeline);
    pass.setScissorRect(0, from, this.width, this.height - from);
    pass.setBindGroup(0, device.createBindGroup({ layout, entries: [{ binding: 0, resource: { buffer: this.lastUniform } },
      { binding: 1, resource: sums.views[0] }, { binding: 2, resource: sums.views[1] }] }));
    pass.draw(3);
  }

  /** The next display frame's band, drawn alone over the kept scene if it can (`replay`) once that frame's callbacks have run: a motion draws from one, and a band ahead of it drew the scene twice a frame. */
  private aloneAfter(march: number): void {
    requestAnimationFrame(() => setTimeout(() => {
      if (march !== this.marches) return;
      this.ctx.bandOnly = true;
      try { this.ctx.redraw(); } finally { this.ctx.bandOnly = false; }
    }, 0));
  }

  /** Time the band just encoded once the card has done it, and ask for the frame that marches the next. */
  private nextBand(rows: number, alone: boolean): void {
    // Timed from when the work submitted ahead of the band is done, so a card still busy with earlier frames, or a page
    // still loading, does not read as a slow band.
    // A card that reports both at once (Metal polls them together) gives no time for the work ahead: the band is then
    // timed from when it was encoded.
    const encoded = performance.now(), march = this.marches;
    let ahead = encoded;
    void this.ctx.device.queue.onSubmittedWorkDone().then(() => { ahead = performance.now(); });
    setTimeout(() => {
      void this.ctx.device.queue.onSubmittedWorkDone().then(() => {
        const done = performance.now();
        this.bandMs = done - (done - ahead > 0.5 ? Math.max(ahead, encoded) : encoded); this.bandRows = Math.max(1, rows); this.bandAlone = alone;
        if (march === this.marches) this.aloneAfter(march);
      });
    }, 0);
  }

  /** A medium of nothing, bound where no far cell is read from one. */
  private blankMedium(): GPUTexture {
    this.emptyMedium ??= this.ctx.device.createTexture({ label: "no far medium", size: [1, 1, 3], dimension: "3d", format: "rgba32float",
      usage: GPUTextureUsage.TEXTURE_BINDING });
    return this.emptyMedium!;
  }

  /** Whether the picture on screen still waits for bands of its march. */
  get filling(): boolean { return this.active.length > 0 && (this.laidRough || this.done < Math.max(1, this.rect[3])); }

  get isContour(): boolean { return this.mode === "contours"; }
  get reusesSurface(): boolean { return this.reuse && !this.isContour; }
  get needsSnapshot(): boolean { return !this.reuse && !this.isContour; }
  get buildsSurface(): boolean { return !this.reuse && this.active.length > 0; }

  held(): Record<string, number> { return { ...this.engine.held(), "density uniforms": this.draws.length * 512 + 48 }; }
  dispose(): void { this.engine.dispose(); this.cropUniform.destroy(); this.lastUniform.destroy(); this.draws.forEach(d => d.uniform.destroy()); this.emptyMedium?.destroy(); this.keep?.destroy(); }
}
