import {
  BufferGeometry,
  Data3DTexture,
  DataTexture,
  NoBlending,
  Mesh,
  NearestFilter,
  RGBAFormat,
  ShaderMaterial,
  UnsignedByteType,
  Vector3,
  Vector4,
} from "three";
import { fieldOf, fieldReady, fieldShape, prepareField } from "./region-fields";
import { cellBox, regionDomain } from "./region-domain";
import { drawnField } from "./region-drawn-field";
import { regionMaterial } from "./region-material";
import { fieldTexture } from "./region-textures";
import { RegionWarp } from "./region-warp";
import { installRegionDetail } from "./region-detail";
import { pathWeights } from "../glide";
import { channels } from "../../lib/color";
import { type SceneUniforms } from "./imposters";
import { followViewport } from "./instances";
import { REGION_SURFACE_LAYER, RegionOutlinePass, type RegionOutline, type SurfaceSlots } from "./region-outline";

export type { RegionOutline };

/**
 * Mark regions drawn as one field marched along each pixel's ray (`spec/rendering/marks.md`).
 *
 * A frame's regions arrive as a grid of region numbers (`cavitas/studio/document_regions.py`). Each grid is turned,
 * once, into a field: how far each point is inside some region, smoothed over its neighbours, beside the region
 * number. The pixel shows the first point along its ray where the field crosses one half, coloured as that region,
 * lit by the field's gradient and written at that depth. So:
 *
 * - **only the nearest surface is drawn**, and a region or an atom further back never shows in front of one nearer,
 *   whatever order anything was drawn in;
 * - **a frame between two frames is on the atoms' own curve through four frames' fields**: the inside-ness of the frame
 *   before, the two frames of the step and the frame after are packed into one texture's four channels and weighted as
 *   the atoms are, so a region grows, shrinks, splits and joins as the frames play with no kink at each frame, for one
 *   texture read a march step instead of two; its colour crosses from one frame's to the next's over the step;
 * - **a set of regions arrives and leaves by fading**, over the marker transition, as a sphere marker does; a region
 *   on only one frame of a step keeps its shape and fades in or out over that step.
 *
 * Fields are kept per grid for as long as the grid is (`fieldOf`), so playback and every rebuild read them.
 */

export type { RegionFrame, RegionVolume } from "./region-types";
import type { RegionVolume } from "./region-types";
export { fieldOf };
export { packedCurve } from "./region-curves";
import { drawnNumbers, packedCurve } from "./region-curves";
const EMPTY = new Uint8Array(4);
const FIELDS_AHEAD = 8;
function prepareAhead(volume: RegionVolume, four: number[]): void {
  if (!four.every(frame => volume.frames[frame])) return;
  const later = (work: () => void) => typeof requestIdleCallback === "function" ? requestIdleCallback(work, { timeout: 200 }) : setTimeout(work, 0);
  later(() => packedCurve(volume, four));
}

/** One set of regions on screen: a box, its material, and which frames its two textures hold. */
class RegionDraw {
  /** One box a cell, each with its own material holding the same uniforms but its own opacity. */
  meshes: Mesh[] = [];
  /** The uniforms every cell's material shares. */
  readonly material: ShaderMaterial;
  private box: BufferGeometry;
  private opacity: Data3DTexture | null = null;
  private layoutKey = "";
  private readonly palette: DataTexture;
  private readonly held: [number, number] = [-1, -1];
  /** The four frames the curve texture holds, as `prev,from,to,next`, and the step weights along them. */
  private curveKey = "";
  private readonly weights = new Float64Array(4);
  /** The fade eased between, and when: arriving from 0 to 1, leaving back to 0. */
  private motion: { from: number; to: number; began: number; duration: number; done?: () => void } | null = null;
  /** Its own fade, arriving or leaving, and the factor a pass loop lays over every set (`RegionStage.dim`). */
  private own = 1;
  private dimmed = 1;

  constructor(public volume: RegionVolume, values: Partial<SceneUniforms>, skip: SurfaceSlots | null = null, warp?: RegionWarp) {
    this.material = regionMaterial(values, volume.matrix, skip, warp);
    const reciprocal = (this.material.uniforms.toFrac.value as {elements:number[]}).elements;
    const spacing = Math.min(...volume.frames.flatMap((frame) => frame
      ? fieldShape(frame.grid).map((n, axis) => 1 / (n * Math.hypot(reciprocal[axis],reciprocal[axis+3],reciprocal[axis+6]))) : []));
    this.material.uniforms.regionStep.value = 0.5 * (Number.isFinite(spacing) ? spacing : 0.5);
    this.palette = new DataTexture(new Uint8Array(256 * 2 * 4), 256, 2, RGBAFormat, UnsignedByteType);
    this.palette.minFilter = NearestFilter;
    this.palette.magFilter = NearestFilter;
    this.palette.needsUpdate = true;
    this.material.uniforms.regionPalette.value = this.palette;
    this.box = cellBox(volume.matrix);
    this.dress(volume);
    this.lay(volume.cells, volume.outline);
  }

  /** Draw the regions themselves, or turned inside out as the solid around them. */
  private dress(volume: RegionVolume): void {
    const uniforms = this.material.uniforms;
    uniforms.regionInvert.value = volume.inverse ? 1 : 0;
    const cut=volume.cut;
    uniforms.regionCutOn.value=cut?1:0;
    if(cut) (uniforms.regionCut.value as Vector4).set(cut.normal[0],cut.normal[1],cut.normal[2],cut.normal.reduce((s,x,i)=>s+x*cut.point[i],0));
    const rgb = volume.inverse ? channels(volume.inverse.color) : null;
    if (rgb && volume.inverse) {
      (uniforms.regionSolid.value as Vector4).set(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255,
        Math.max(0, Math.min(1, volume.inverse.opacity)));
    }
  }

  /** Take `volume`'s colours and opacities for the same grids, without the regions arriving again. */
  repaint(volume: RegionVolume): void {
    this.volume = volume;
    // The packed step holds what the old colours drew (packedCurve), so it is packed again for the new ones.
    this.curveKey = "";
    const held = [...this.held] as [number, number];
    this.held[0] = this.held[1] = -1;
    if (held[0] >= 0) this.hold(0, held[0]);
    if (held[1] >= 0) this.hold(1, held[1]);
    this.dress(volume);
    this.lay(volume.cells, volume.outline);
  }

  /**
   * Draw the regions in these cells, at these opacities; outlined, each cell also marches them on
   * `REGION_SURFACE_LAYER` into the outline's surface buffer (`gl/region-outline.ts`).
   */
  lay(cells: RegionVolume["cells"], outline: RegionOutline | null | undefined): void {
    const key=JSON.stringify([this.volume.matrix,this.volume.origin ?? [0,0,0],cells,Boolean(outline)]);
    if(key===this.layoutKey){
      for(const mesh of this.meshes)if(!this.surfaces.includes(mesh))(mesh.material as ShaderMaterial).userData.regionOutline=outline;
      return;
    }
    this.layoutKey=key;
    for (const mesh of this.meshes) {
      mesh.removeFromParent();
      if (mesh.material !== this.material) (mesh.material as ShaderMaterial).dispose();
    }
    this.surfaces = [];
    const domain=regionDomain(this.volume.matrix,cells,this.volume.origin);
    this.box.dispose(); this.box=cellBox(this.volume.matrix,domain.low,domain.high);
    this.opacity?.dispose(); this.opacity=domain.texture;
    const u=this.material.uniforms;
    (u.regionLow.value as Vector3).fromArray(domain.low); (u.regionHigh.value as Vector3).fromArray(domain.high);
    u.regionOpacity.value=domain.texture; u.regionHoles.value=domain.holes;
    u.regionReach.value=1.01*Math.hypot(...[0,1,2].map(d=>this.volume.matrix.reduce((s,row,a)=>s+Math.abs(row[d])*(domain.high[a]-domain.low[a]),0)));
    const base = this.material;
    const made = (group: { value: number }, surface: boolean) => {
      const material = new ShaderMaterial({
        glslVersion: base.glslVersion,
        vertexShader: base.vertexShader,
        fragmentShader: base.fragmentShader,
        transparent: surface ? false : base.transparent,
        depthWrite: surface ? true : base.depthWrite,
        depthTest: base.depthTest,
        side: base.side,
        // The surface pass makes the buffer the fill reads, so it never reads it.
        uniforms: { ...base.uniforms, groupOpacity: group,
          ...(surface ? { regionSkip: { value: 0 }, regionSurfaces: { value: null } } : {}) },
        ...(surface ? { defines: { SURFACE_PASS: "" }, blending: NoBlending } : {}),
      });
      material.userData.region = true;
      if (!surface) material.userData.regionOutline = outline;
      const mesh = new Mesh(this.box, material);
      followViewport(mesh, material);
      installRegionDetail(mesh);
      mesh.frustumCulled = false;
      mesh.renderOrder = REGION_ORDER;
      if (surface) {
        mesh.layers.set(REGION_SURFACE_LAYER);
        this.surfaces.push(mesh);
      }
      return mesh;
    };
    const group={ value:1 };
    this.meshes=domain.empty?[]:outline?[made(group,false),made(group,true)]:[made(group,false)];
  }

  /** The cells' surface meshes, marched for the outline; none when the regions are not outlined. */
  surfaces: Mesh[] = [];

  /** Half the distance between two grid points, Å: how far the march steps. */
  get step(): number {
    return this.material.uniforms.regionStep.value as number;
  }

  materials(): ShaderMaterial[] {
    return this.meshes.map((mesh) => mesh.material as ShaderMaterial);
  }

  /** Draw `phase` of the way from frame `from` to frame `to` (one frame's regions on every frame of a still). */
  place(from: number, to: number, phase: number): void {
    const count = this.volume.frames.length;
    const clamp = (frame: number) => (count === 1 ? 0 : Math.max(0, Math.min(count - 1, frame)));
    from = clamp(from);
    to = clamp(to);
    let mix = phase;
    if (this.held[0] === from && this.held[1] === to) mix = phase;
    else if (this.held[0] === to && this.held[1] === from) mix = 1 - phase;
    else if (this.held[0] === from) this.hold(1, to);
    else if (this.held[1] === from) { this.hold(0, to); mix = 1 - phase; }
    else if (this.held[0] === to) { this.hold(1, from); mix = 1 - phase; }
    else if (this.held[1] === to) this.hold(0, from);
    else { this.hold(0, from); this.hold(1, to); }
    this.material.uniforms.regionMix.value = from === to ? (this.held[0] === from ? 0 : 1) : mix;
    this.prepare(from, to);
    this.curve(from, to, phase);
  }

  /**
   * Make the fields of the frames the playhead reaches next, ahead of it (both ways from a still frame), wrapping past either end of
   * the run as a looping playhead does: the fields kept are bounded (`FIELD_BYTES`), so a long run's first frames are gone by its last.
   */
  private prepare(from: number, to: number): void {
    const count = this.volume.frames.length;
    const ways = from === to ? [1, -1] : [to > from ? 1 : -1];
    for (const way of ways) {
      for (let reach = 1; reach <= Math.min(FIELDS_AHEAD, count - 1); reach += 1) {
        const frame = this.volume.frames[(((to + way * reach) % count) + count) % count];
        if (frame && !fieldReady(frame.grid)) void prepareField(frame.grid);
      }
    }
  }

  /**
   * Put the step's four frames, the one before, its two and the one after (in the direction it is played), in the
   * curve texture, and weight them as the atoms' curve does; a still frame, or grids of different shapes, mix two.
   */
  private curve(from: number, to: number, phase: number): void {
    const uniforms = this.material.uniforms;
    const count = this.volume.frames.length;
    if (count < 2 || this.volume.direct) {
      uniforms.regionCurved.value = 0;
      return;
    }
    const ahead = to > from ? 1 : -1;
    const clamp = (frame: number) => Math.max(0, Math.min(count - 1, frame));
    // A frame at rest reads the same smoothed field the steps either side of it pass through, so stopping or starting
    // changes nothing on screen.
    const four = from === to ? [from, from, from, from] : [clamp(from - ahead), from, to, clamp(to + ahead)];
    const key = four.join(",");
    if (key !== this.curveKey) {
      const packed = packedCurve(this.volume, four);
      if (!packed) {
        uniforms.regionCurved.value = 0;
        return;
      }
      let texture = uniforms.regionCurve.value as Data3DTexture;
      const [n0, n1, n2] = fieldShape(this.volume.frames[from]!.grid);
      // A texture's storage is fixed at its first upload, so one of another size is a new texture.
      if (texture.image.width !== n2 || texture.image.height !== n1 || texture.image.depth !== n0) {
        texture.dispose();
        uniforms.regionCurve.value = texture = fieldTexture();
      }
      texture.image = { data: packed, width: n2, height: n1, depth: n0 };
      texture.needsUpdate = true;
      this.curveKey = key;
      if (to + ahead >= 0 && to + ahead < count) prepareAhead(this.volume, [from, to, to + ahead, clamp(to + 2 * ahead)]);
    }
    const [w0, w1, w2, w3] = pathWeights(from === to ? 0 : phase, this.weights);
    (uniforms.regionWeights.value as Vector4).set(w0, w1, w2, w3);
    uniforms.regionCurved.value = 1;
  }

  /** A held frame's field as drawn with some regions hidden (`drawnField`), for as long as the frame is held with those colours. */
  private readonly shown: ({ source: Uint8Array; key: string; data: Uint8Array } | null)[] = [null, null];

  private hold(slot: 0 | 1, frame: number): void {
    const texture = this.material.uniforms[slot ? "regionFieldB" : "regionFieldA"].value as Data3DTexture;
    const shape = this.material.uniforms[slot ? "regionShapeB" : "regionShapeA"].value as Vector3;
    const drawn = this.volume.frames[frame];
    const row = this.palette.image.data as Uint8Array;
    row.fill(0, slot * 1024, slot * 1024 + 1024);
    drawn?.colors.forEach((color, at) => {
      const rgb = color ? channels(color) : null;
      if (!rgb || at + 1 > 255) return;
      const opacity = Math.max(0, Math.min(1, drawn.opacities?.[at] ?? 1));
      row.set([rgb[0], rgb[1], rgb[2], Math.max(1, Math.round(255 * opacity))], slot * 1024 + 4 * (at + 1));
    });
    if (drawn) {
      const [n0, n1, n2] = fieldShape(drawn.grid);
      const source = fieldOf(drawn.grid), numbers = drawnNumbers(drawn), key = numbers.join("");
      let kept = this.shown[slot];
      if (!kept || kept.source !== source || kept.key !== key) kept = this.shown[slot] = { source, key, data: drawnField(drawn.grid, numbers) };
      texture.image = { data: kept.data, width: n2, height: n1, depth: n0 };
      shape.set(n0, n1, n2);
    } else {
      this.shown[slot] = null;
      texture.image = { data: EMPTY, width: 1, height: 1, depth: 1 };
      shape.set(1, 1, 1);
    }
    texture.needsUpdate = true;
    this.palette.needsUpdate = true;
    this.held[slot] = frame;
  }

  /** Fade the regions from `from` to `to` (0 none, 1 whole) over `duration` ms, then call `done`. */
  ease(from: number, to: number, now: number, duration: number, done?: () => void): void {
    this.motion = duration > 0 ? { from, to, began: now, duration, done } : null;
    this.own = duration > 0 ? from : to;
    this.writeFade();
    if (duration <= 0) done?.();
  }

  /** Bring the fade to `now`; true while it is still moving. */
  tick(now: number): boolean {
    const motion = this.motion;
    if (!motion) return false;
    const share = Math.min(1, (now - motion.began) / motion.duration);
    const eased = share * share * (3 - 2 * share);
    this.own = motion.from + (motion.to - motion.from) * eased;
    this.writeFade();
    if (share < 1) return true;
    this.motion = null;
    motion.done?.();
    return false;
  }

  /** How far in this set is of its own, before a pass loop's factor. */
  get fade(): number {
    return this.own;
  }

  /** Lay a pass loop's factor over this set's own fade. */
  dim(value: number): void {
    this.dimmed = value;
    this.writeFade();
  }

  private writeFade(): void {
    this.material.uniforms.regionFade.value = this.own * this.dimmed;
  }

  dispose(): void {
    for (const mesh of this.meshes) {
      mesh.removeFromParent();
      (mesh.material as ShaderMaterial).dispose();
    }
    this.box.dispose();
    for (const name of ["regionFieldA", "regionFieldB", "regionCurve"]) (this.material.uniforms[name].value as Data3DTexture).dispose();
    this.palette.dispose();
    this.opacity?.dispose();
    this.material.dispose();
  }
}

/** Drawn after every other translucent layer: what it covers has been drawn, and it is cut by the opaque depth. */
const REGION_ORDER = 30;

/**
 * The regions one viewer draws, kept across the rebuilds of the layer they stand in, so a restyle redraws nothing
 * and a new answer's regions arrive while the last answer's leave.
 */
export class RegionStage {
  private current: RegionDraw | null = null;
  private leaving: RegionDraw[] = [];
  /** A step from one frame's regions to the next's in flight: where it lands, and how it moves there. */
  private stepping: { target: RegionVolume; values: Partial<SceneUniforms>; began: number; duration: number;
    curve: (phase: number) => number } | null = null;
  private frame: [number, number, number] = [0, 0, 0];
  private running = 0;
  /** A pass loop's factor over every set (`viewer/pass-fade.ts`); 1 when no pass is fading. */
  private dimmed = 1;
  private readonly listeners = new Set<() => void>();
  /** The outline of every set of regions on screen, one pass for the viewer (`gl/region-outline.ts`). */
  private readonly outline = new RegionOutlinePass();
  /** How far the framework carried the walls from where they were searched, read by every set on screen. */
  readonly warp = new RegionWarp();

  constructor(private readonly redraw: () => void) {}

  /** Hand the outline the sets of regions now on screen, in the arriving set's style. */
  private outlined(): void {
    const draws = [...this.leaving, ...(this.current ? [this.current] : [])];
    const lead = this.current ?? this.leaving[this.leaving.length - 1] ?? null;
    const style = lead?.volume.outline ?? null;
    this.outline.set(style, style ? draws.flatMap((draw) => draw.surfaces) : [], lead?.volume.matrix ?? null,
      lead?.step ?? 0.3, lead?.material ?? null);
  }

  /** Call `listener` whenever a new set of regions is made, so the layer standing them adds its mesh. */
  onChange(listener: () => void): void {
    this.listeners.add(listener);
  }

  offChange(listener: () => void): void {
    this.listeners.delete(listener);
  }

  /** Show `volume` (null: none), arriving over `duration` ms when its regions are not the ones on screen. */
  show(volume: RegionVolume | null, values: Partial<SceneUniforms>, duration: number): void {
    const now = performance.now();
    // The regions a step in flight is moving to, drawn again (a restyle, the same frame redrawn), leave it moving;
    // anything else lands it at once, so what follows starts from the frame it was stepping to.
    if (this.stepping && volume && sameRegions(this.stepping.target, volume)) {
      this.stepping.target = volume;
      this.stepping.values = values;
      return;
    }
    if (this.stepping) {
      const { target, values: landing } = this.stepping;
      this.stepping = null;
      this.current?.dispose();
      this.current = this.made(new RegionDraw(target, landing, this.outline.slots, this.warp));
      this.current.place(...this.frame);
      this.current.ease(1, 1, now, 0);
    }
    if (this.current && volume && sameRegions(this.current.volume, volume)) {
      this.current.repaint(volume);
      this.outlined();
      for (const listener of this.listeners) listener();
      return;
    }
    if (this.current) {
      const going = this.current;
      this.leaving.push(going);
      going.ease(going.fade, 0, now, this.dimmed < 1 ? 0 : duration, () => {
        this.leaving = this.leaving.filter((one) => one !== going);
        going.dispose();
        this.outlined();
      });
    }
    this.current = volume ? this.made(new RegionDraw(volume, values, this.outline.slots, this.warp)) : null;
    this.current?.place(...this.frame);
    // While a pass loop holds the display faded, a new set comes in at once: the loop's fade is what reveals it.
    this.current?.ease(0, 1, now, this.dimmed < 1 ? 0 : duration);
    this.outlined();
      for (const listener of this.listeners) listener();
    this.animate();
  }

  /**
   * Step from the regions on screen to `volume`'s, one frame to one frame, by moving each region's surface from the
   * one to the other over `duration` ms along `curve`, rather than fading one set out and the other in: a step
   * between two frames of a followed run whose cell changes, where each frame is a scene of its own (user,
   * 2026-11-06: "the sphere and fill always have the fade in and out animation between frames causing it to flash").
   * Anything else is shown as `show` shows it.
   */
  step(volume: RegionVolume | null, values: Partial<SceneUniforms>, duration: number, curve: (phase: number) => number): void {
    const from = this.stepping ? this.stepping.target.frames[0] : this.current?.volume.frames.length === 1 ? this.current.volume.frames[0] : null;
    const to = volume?.frames.length === 1 ? volume.frames[0] : null;
    if (!volume || !from || !to || duration <= 0) {
      this.stepping = null;
      this.show(volume, values, duration);
      return;
    }
    const now = performance.now();
    const moving = this.made(new RegionDraw({ ...volume, frames: [from, to], direct: true }, values, this.outline.slots, this.warp));
    moving.place(0, 1, 0);
    moving.ease(1, 1, now, 0);
    this.current?.dispose();
    this.current = moving;
    this.stepping = { target: volume, values, began: now, duration, curve };
    this.outlined();
      for (const listener of this.listeners) listener();
    this.animate();
  }

  /** Lay a pass loop's fade over every set on screen and every set to come: 1 is none. */
  dim(value: number): void {
    if (value === this.dimmed) return;
    this.dimmed = value;
    for (const draw of [...this.leaving, ...(this.current ? [this.current] : [])]) draw.dim(value);
    this.redraw();
  }

  private made(draw: RegionDraw): RegionDraw {
    draw.dim(this.dimmed);
    return draw;
  }

  place(from: number, to: number, phase: number): void {
    this.frame = [from, to, phase];
    if (!this.stepping) this.current?.place(from, to, phase);
  }

  /** Bring a step to `now`; once it lands, the frame it landed on is drawn as itself. True while it is still moving. */
  private advance(now: number): boolean {
    const stepping = this.stepping;
    if (!stepping || !this.current) return false;
    const share = Math.min(1, (now - stepping.began) / stepping.duration);
    this.current.place(0, 1, stepping.curve(share));
    if (share < 1) return true;
    this.stepping = null;
    const landed = this.made(new RegionDraw(stepping.target, stepping.values, this.outline.slots, this.warp));
    landed.place(...this.frame);
    landed.ease(1, 1, now, 0);
    this.current.dispose();
    this.current = landed;
    this.outlined();
      for (const listener of this.listeners) listener();
    return false;
  }

  meshes(): Mesh[] {
    return [...[...this.leaving, ...(this.current ? [this.current] : [])].flatMap((draw) => draw.meshes),
      this.outline.hook, this.outline.mesh];
  }

  materials(): ShaderMaterial[] {
    return [...this.leaving, ...(this.current ? [this.current] : [])].flatMap((draw) => draw.materials());
  }

  private animate(): void {
    if (this.running) return;
    const step = () => {
      const now = performance.now();
      let moving = this.advance(now);
      for (const draw of [...this.leaving, ...(this.current ? [this.current] : [])]) moving = draw.tick(now) || moving;
      this.redraw();
      this.running = moving ? requestAnimationFrame(step) : 0;
    };
    this.running = requestAnimationFrame(step);
  }

  dispose(): void {
    if (this.running) cancelAnimationFrame(this.running);
    this.running = 0;
    this.stepping = null;
    for (const draw of [...this.leaving, ...(this.current ? [this.current] : [])]) draw.dispose();
    this.leaving = [];
    this.current = null;
    this.outline.hook.removeFromParent();
    this.outline.mesh.removeFromParent();
    this.outline.dispose();
    this.warp.dispose();
  }
}

function sameRegions(a: RegionVolume, b: RegionVolume): boolean {
  return a.frames.length === b.frames.length && a.matrix.flat().join() === b.matrix.flat().join() &&
    a.frames.every((frame, at) => {
      const other = b.frames[at];
      return frame === other || (frame !== null && other !== null && frame.grid === other.grid);
    });
}
