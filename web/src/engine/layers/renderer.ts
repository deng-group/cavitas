/**
 * The meshes of a layer set's shapes, one a shape, drawn by both backends from rows written once
 * (`engine/layers/rows.ts`, `viewer/gl/pieces.ts`). A camera move writes nothing, a playhead move at most the uniforms
 * of the shapes it changes. No active layer means no draw hook. Contract: spec/engine/layers.md, Pieces.
 */
import { BufferGeometry, DataTexture, FloatType, InstancedBufferGeometry, Matrix3, Matrix4, Mesh, NearestFilter, Object3D, RGBAFormat, Vector3, Vector4, type ShaderMaterial, type Texture, type Vector2 } from "three";
import { CORNERS, followViewport, shareCorners } from "../../viewer/gl/instances";
import { shapeOf } from "../../viewer/gl/position-texture";
import { PIECE_CORNERS, pieceMaterial, type PiecePass } from "../../viewer/gl/pieces";
import { nearness, ribbonGeometry } from "../../viewer/gl/ribbon";
import { pixelsAt, stripAt } from "../../viewer/ribbon-strip";
import type { Mat3, Vec3 } from "../../types";
import type { AnchorFrame } from "../marker-types";
import type { BoundFrame, BoundLayer } from "./binding";
import { STRIP, stripOf } from "./atom-paint";
import { rgb } from "./paint";
import { isNumbers, pieceKind, pieceReach, pieceRows, sameRows, standsIn, type PieceKind, type PieceReach, type PieceRows } from "./rows";
import { framesAt, sampleLayer, standing, travelOf, windowAt, type Part, type TimeWindow } from "./sample";
import type { LayerSet } from "./set";
import { tracks } from "./tracks";

type Slots = Record<string, { value: any }>;
export interface LayerDrawContext extends AnchorFrame {
  time: number;
  damping: number;
  inverse: Mat3;
  /** The displayed window in fractional coordinates, which cuts a layer of kind `cell`. */
  lower: readonly number[];
  upper: readonly number[];
  /** The cut plane, which cuts every layer. */
  plane: { normal: Vec3; point: Vec3 } | null;
  /** The first displayed cell, and how many there are along each axis. */
  firstCell: readonly number[];
  cells: readonly number[];
  /** The uniforms of the atoms' own material that say where the atoms are, how they are lit and the haze: shared, so a write there reaches the layers. */
  scene: Slots | null;
  /** The sites the layers name, where the scene's own textures do not hold every atom's place: a site's texel, and where a texel stands. */
  named?: { index(site: number): number; at(texel: number): Vec3 };
  color: string;
}
/** Uniforms a piece reads off the atoms' material. */
const SCENE_SLOTS = ["positionsBefore", "positionsFrom", "positionsTo", "positionsAfter", "positionsShape", "phase", "curved", "weights",
  "lightDirection", "lightFloor", "fogColor", "fogLevel", "fogNear", "fogFar"];
/** After the cavity markers and before the regions, each layer after the one set before it. */
const LAYER_ORDER = 21;
const corner = new Vector3(), viewport = new Vector4(), modelView = new Matrix4();

interface CardRows { rows: PieceRows; texture: DataTexture; reach: PieceReach; matrix: Mat3; named: LayerDrawContext["named"]; home: LayerDrawContext["home"]; stands: Int32Array | null }
/** A shape as it is drawn now: its rows, those of the frame it is on its way to, and the uniforms the card places them by. */
export interface DrawnPiece { layer: string; shape: string; kind: PieceKind; primitive: any; rows: PieceRows; to: PieceRows; uniforms: Slots }
interface Drawn {
  piece: Pick<DrawnPiece, "primitive" | "rows" | "to">;
  kind: PieceKind;
  geometry: BufferGeometry;
  passes: Record<PiecePass, Mesh<BufferGeometry, ShaderMaterial> | null>;
  /** Every pass draws with these slots. */
  uniforms: Slots;
  strip: DataTexture | null;
  painted: unknown;
  faint: boolean | null;
  /** The layer and the shape in it the pieces belong to, for a click. */
  shape: { layer: string; shape: string };
  /** A ball round its points, by which a ribbon is drawn in as many corners as its size asks. */
  ball: { centre: Vector3; radius: number };
}

interface Standing { part: Part; id: string; layer: BoundLayer; time: number }

export class LayerRenderer {
  readonly root = new Object3D();
  /** The shapes drawn elsewhere, each with its layer's name, the layer it is read from and the time it stands at (`standing`). */
  readonly labels: Standing[] = [];
  readonly fields: Standing[] = [];
  /** The box in Å round what is drawn past the displayed cells, or null for none: how far the camera has to stand off. */
  bounds: { low: Vec3; high: Vec3 } | null = null;
  pending = false;
  private readonly drawn = new Map<string, Drawn>();
  private readonly rows = new Map<object, CardRows>();
  private stood: LayerDrawContext | null = null;
  private way = 1;
  constructor(private layers: LayerSet) {}

  /** The layers, or a setting they name, have changed. */
  invalidate(): void { this.stood = null; }

  draw(context: LayerDrawContext): void {
    if (this.stood && sameStand(this.stood, context)) return;
    if (this.stood && context.time !== this.stood.time) this.way = context.time > this.stood.time ? 1 : -1;
    const used = new Set<string>(), read = new Set<object>();
    this.labels.length = this.fields.length = 0; this.pending = false; this.bounds = null;
    let order = 0, travels = false;
    for (const [id, set] of this.layers.entries) {
      order++;
      const held = standing(set, context.time);
      if (!held || held.layer !== set || held.time !== context.time) this.pending = true;
      if (!held) continue;
      const { layer, time } = held, parts = sampleLayer(layer, time, context.damping)!;
      const window = windowAt(layer, time), ahead = this.ahead(layer, time, context.damping);
      for (const [index, part] of parts.entries()) {
        const { primitive, next } = part;
        if (primitive.primitive === "labels") { this.labels.push({ part, id, layer, time }); continue; }
        if (primitive.primitive === "field-surface") { this.fields.push({ part, id, layer, time }); continue; }
        const key = `${id}:${primitive.id}:${index}`, coming = ahead?.primitives.find(p => p.id === primitive.id);
        used.add(key); travels ||= Boolean(part.links);
        for (const shape of [primitive, next, coming]) if (shape) read.add(shape);
        const held = this.drawPart(id, key, part, layer, window, context, LAYER_ORDER + order / 1000);
        held.uniforms.rowsAhead.value = coming ? this.rowsOf(coming, context).texture : null;
      }
    }
    for (const [key, held] of this.drawn) if (!used.has(key)) { this.release(held); this.drawn.delete(key); }
    for (const [primitive, held] of this.rows) if (!read.has(primitive)) this.drop(primitive, held);
    this.stood = travels || this.pending ? null : context;
  }

  /** The frame after the next one the way the playhead moves, whose rows are made and sent before they are needed. */
  private ahead(layer: BoundLayer, time: number, damping: number): BoundFrame | null | undefined {
    if (layer.description.time.mode === "static") return null;
    const { index, next } = framesAt(layer, time);
    return tracks(layer, damping).frames[this.way > 0 ? next + 1 : index - 1];
  }

  /** Let a shape's rows go, and their texture once no other shape reads it. */
  private drop(primitive: object, held: CardRows): void {
    this.rows.delete(primitive);
    if (![...this.rows.values()].includes(held)) held.texture.dispose();
  }

  private rowsOf(primitive: any, context: LayerDrawContext): CardRows {
    let held = this.rows.get(primitive);
    if (!held) {
      // A layer written again with the same arrays, for another range or radius, keeps its rows on the card.
      held = [...this.rows].find(([other]) => sameRows(other, primitive))?.[1];
      if (held) this.rows.set(primitive, held);
    }
    // Atoms that crossed a face stand in another copy, and what follows them with them.
    let stands = held?.stands ?? null;
    if (!held || held.home !== context.home) {
      const now = standsIn(primitive, context.home);
      if (held && now?.length === stands?.length && (now ?? []).every((value, index) => value === stands![index])) held.home = context.home;
      stands = now;
    }
    if (!held || held.named !== context.named || held.home !== context.home) {
      if (held) this.drop(primitive, held);
      let shape: [number, number] = [1, 1];
      const rows = pieceRows(primitive, floats => { shape = shapeOf(Math.max(1, floats / 4)); return new Float32Array(shape[0] * shape[1] * 4); }, context.named?.index, context.home);
      held = { home: context.home, stands, rows, texture: textureOf(rows.texels, ...shape), reach: reachOf(rows, context), matrix: context.matrix, named: context.named };
      this.rows.set(primitive, held);
    } else if (held.matrix !== context.matrix) { held.reach = reachOf(held.rows, context); held.matrix = context.matrix; }
    return held;
  }

  private drawPart(id: string, key: string, part: Part, layer: BoundLayer, window: TimeWindow | null, context: LayerDrawContext, order: number): Drawn {
    const { primitive: p, next, across } = part, kind = pieceKind(p), { value } = layer, from = this.rowsOf(p, context), to = next ? this.rowsOf(next, context) : from;
    let held = this.drawn.get(key);
    if (!held || held.kind !== kind) { if (held) this.release(held); this.drawn.set(key, held = made(kind, { layer: id, shape: p.id }, { primitive: p, rows: from.rows, to: to.rows })); }
    held.piece = { primitive: p, rows: from.rows, to: to.rows };
    const { uniforms: u } = held, { rows } = from;
    const between = (name: string, otherwise = 0): number => {
      const here = isNumbers(p[name]) || p[name] === undefined ? otherwise : Math.max(0, Number(value(p[name])));
      return next && next[name] !== undefined && !isNumbers(next[name]) ? here + across * (Math.max(0, Number(value(next[name]))) - here) : here;
    };
    if (context.scene && u.phase !== context.scene.phase) {
      for (const name of SCENE_SLOTS) if (context.scene[name]) u[name] = context.scene[name];
      for (const mesh of Object.values(held.passes)) if (mesh) for (const name of SCENE_SLOTS) mesh.material.uniforms[name] = u[name];
    }
    u.useSites.value = rows.sited || to.rows.sited ? 1 : 0;
    u.instanceRows.value = from.texture; u.rowsTo.value = to.texture;
    u.across.value = next ? across : 0;
    u.rowCount.value = Math.max(1, rows.count);
    matrixOf(u.lattice.value, context.matrix); matrixOf(u.inverseLattice.value, context.inverse);
    // Which images are drawn: every displayed cell's, or, for one cell's worth of pieces, each piece's own that reach into the window.
    const { periodicity } = layer.description, wraps = periodicity === "cell", columns = axesOf(p, context.matrix), thick = this.thickness(p, columns, between);
    const images = periodicity === "none" ? [1, 1, 1] : context.cells.map((count, axis) => {
      if (!wraps) return count;
      const spread = 2 * thick * Math.hypot(context.inverse[0][axis], context.inverse[1][axis], context.inverse[2][axis]);
      return Math.floor(context.upper[axis] - context.lower[axis] + Math.max(from.reach.across[axis], to.reach.across[axis]) + spread) + (rows.sited ? 2 : 1);
    });
    u.wraps.value = wraps ? 1 : 0;
    u.images.value.fromArray(images); u.firstImage.value.fromArray(periodicity === "unwrapped" ? context.firstCell : [0, 0, 0]);
    u.lower.value.fromArray(context.lower); u.upper.value.fromArray(context.upper);
    u.cutOn.value = context.plane ? 1 : 0;
    if (context.plane) { const { normal, point } = context.plane; (u.cutPlane.value as Vector4).set(...normal, normal.reduce((sum, n, axis) => sum + n * point[axis], 0)); }
    u.windowed.value = window && p.sampleFrames ? 1 : 0;
    if (window) (u.timeWindow.value as Vector2).set(Math.max(-1e9, window.low), Math.min(1e9, window.high));
    if (!wraps) this.enclose(from.reach, to.reach, kind === "box" ? 2 * thick : thick, periodicity === "unwrapped" ? context : null);
    this.shape(p, next, kind, u, between, value);
    if (columns) matrixOf(u.axes.value, columns);
    (u.travel.value as Vector3).fromArray(travelOf(part, context));
    this.paint(held, p, value);
    (u.tint.value as Vector3).fromArray(rgb(value(p.style?.color) ?? context.color));
    const own = shareOf(value(p.style?.opacity)), opacity = part.opacity * (next ? own + across * (shareOf(value(next.style?.opacity)) - own) : own);
    u.groupOpacity.value = opacity;
    const drawn = rows.count * images[0] * images[1] * images[2];
    if (held.geometry instanceof InstancedBufferGeometry) held.geometry.instanceCount = drawn;
    else held.geometry.setDrawRange(0, drawn * PIECE_CORNERS(kind as Exclude<PieceKind, "ribbon">));
    held.ball.centre.fromArray(from.reach.low).add(corner.fromArray(from.reach.high)).multiplyScalar(0.5);
    held.ball.radius = corner.distanceTo(held.ball.centre);
    this.stand(held, opacity < 1, order);
    return held;
  }

  /** Take a shape, and its copies in the cells of `cells`, into the box round what is drawn. */
  private enclose(from: PieceReach, to: PieceReach, thick: number, cells: LayerDrawContext | null): void {
    const { low, high } = this.bounds ??= { low: [Infinity, Infinity, Infinity], high: [-Infinity, -Infinity, -Infinity] };
    for (let axis = 0; axis < 3; axis++) {
      let least = 0, most = 0;
      if (cells) for (let edge = 0; edge < 3; edge++) {
        const first = cells.firstCell[edge] * cells.matrix[edge][axis], last = first + (cells.cells[edge] - 1) * cells.matrix[edge][axis];
        least += Math.min(first, last); most += Math.max(first, last);
      }
      low[axis] = Math.min(low[axis], Math.min(from.low[axis], to.low[axis]) + least - thick);
      high[axis] = Math.max(high[axis], Math.max(from.high[axis], to.high[axis]) + most + thick);
    }
  }

  /** How far a shape reaches from the line between a piece's ends. */
  private thickness(p: any, columns: Vec3[] | null, between: (name: string, otherwise?: number) => number): number {
    if (p.primitive === "spheres") return isNumbers(p.radii) ? largest(p.radii) : between("radii");
    if (p.primitive === "tube") return between("radius");
    if (p.primitive === "ribbon") return Math.max(...["widths", "thicknesses"].map(name => isNumbers(p[name]) ? largest(p[name]) : between(name))) / 2;
    if (p.primitive === "lines") return between("width") / 2;
    if (p.primitive === "arrows") return Math.max(between("radius"), between("headRadius"));
    if (p.primitive === "ellipsoid") return Math.max(...p.radii);
    // A box is measured from its middle to its farthest corner, whichever way its edges lean.
    return columns ? 0.5 * Math.max(...[[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([b, c]) => Math.hypot(...columns[0].map((v, axis) => v + b * columns[1][axis] + c * columns[2][axis])))) : 0;
  }

  /** The sizes every piece of a shape shares, as uniforms. */
  private shape(p: any, next: any, kind: PieceKind, u: Slots, between: (name: string, otherwise?: number) => number, value: BoundLayer["value"]): void {
    const scaleOf = (q: any): number => {
      const size = q?.radii ?? q?.radius ?? (q?.width === undefined ? 1 : null);
      return kind === "ellipsoid" || isNumbers(size) ? 1 : size === null ? Math.max(0, Number(value(q.width))) / 2 : Math.max(0, Number(value(size)));
    };
    (u.radiusScale.value as Vector2).set(scaleOf(p), scaleOf(next ?? p));
    if (kind === "ribbon") (u.head.value as Vector2).set(between("widths", 1), between("thicknesses", 1));
    if (kind === "arrow") (u.head.value as Vector2).set(between("headLength"), between("headRadius"));
  }

  private paint(held: Drawn, p: any, value: BoundLayer["value"]): void {
    const { uniforms: u } = held, { paint } = p, mapping = paint?.mapping;
    u.painted.value = !paint ? 0 : mapping ? 1 : 2;
    if (!paint) return;
    const colors = mapping?.map ?? paint.palette;
    if (held.painted !== colors) {
      held.strip?.dispose();
      u.colorStrip.value = held.strip = textureOf(Float32Array.from(stripOf(mapping ?? paint), level => level / 255), STRIP, 1); held.painted = colors;
    }
    if (!mapping) return;
    (u.valueRange.value as Vector2).fromArray(mapping.range.map((end: unknown) => Number(value(end))));
    u.valueLog.value = mapping.scale === "log" ? 1 : 0;
    (u.mapWindow.value as Vector2).fromArray(mapping.window ?? [0, 1]);
  }

  /** A solid shape is one draw; a see-through one its depth and then its nearest surface, so its own pieces never show through one another. */
  private stand(held: Drawn, faint: boolean, order: number): void {
    for (const pass of (faint ? ["depth", "colour"] : ["solid"]) as PiecePass[]) {
      let mesh = held.passes[pass];
      if (!mesh) {
        const material = pieceMaterial(held.kind, pass), { layerBias } = material.uniforms;
        material.uniforms = { ...held.uniforms, layerBias };
        mesh = held.passes[pass] = new Mesh(held.geometry, material);
        mesh.frustumCulled = false; mesh.userData.shape = held.shape; mesh.userData.ball = held.ball;
        followViewport(mesh, material);
        if (held.kind !== "triangle" && held.kind !== "ribbon") shareCorners(mesh, () => held.geometry.drawRange.count / CORNERS);
        const fitViewport = mesh.onBeforeRender;
        mesh.onBeforeRender = function (renderer, scene, camera, ...rest) {
          if (held.kind === "ribbon") {
            // Not the mesh's own `modelViewMatrix`, which three makes after this hook: it is the last draw's.
            const { start, count } = stripAt(pixelsAt(camera.projectionMatrix, renderer.getCurrentViewport(viewport).w, nearness(this as Mesh, modelView.multiplyMatrices(camera.matrixWorldInverse, (this as Mesh).matrixWorld))), (held.geometry as InstancedBufferGeometry).instanceCount);
            held.geometry.setDrawRange(start, count);
          }
          const { value } = held.uniforms.rowsAhead;
          if (value) renderer.initTexture(value);
          fitViewport.call(this, renderer, scene, camera, ...rest);
        };
      }
      mesh.renderOrder = pass === "solid" ? 0 : pass === "depth" ? order : order + 0.0005;
    }
    if (held.faint === faint) return;
    held.faint = faint;
    for (const [pass, mesh] of Object.entries(held.passes)) if (mesh) if ((pass !== "solid") === faint) this.root.add(mesh); else this.root.remove(mesh);
  }

  /** Every shape drawn, for whoever works out on the page where it stands (`viewer/covering-pieces.ts`). */
  pieces(): DrawnPiece[] { return [...this.drawn.values()].map(({ kind, shape, piece, uniforms }) => ({ ...shape, ...piece, kind, uniforms })); }

  private release(held: Drawn): void {
    held.geometry.dispose(); held.strip?.dispose();
    for (const mesh of Object.values(held.passes)) if (mesh) { this.root.remove(mesh); mesh.material.dispose(); }
  }
  dispose(): void {
    for (const held of this.drawn.values()) this.release(held);
    for (const { texture } of this.rows.values()) texture.dispose();
    this.drawn.clear(); this.rows.clear(); this.root.clear();
  }
}
/** A box's edges or an ellipsoid's half-axes, in Å. */
const axesOf = (p: any, matrix: Mat3): Vec3[] | null => p.primitive === "ellipsoid" ? p.axes.map((axis: Vec3, i: number) => axis.map(v => v * p.radii[i]))
  : p.primitive !== "box" ? null : p.edges.map((edge: Vec3) => p.space === "cartesian" ? edge : [0, 1, 2].map(axis => edge.reduce((sum, v, i) => sum + v * matrix[i][axis], 0)));
const reachOf = (rows: PieceRows, context: LayerDrawContext): PieceReach =>
  pieceReach(rows, context.named ? { matrix: context.matrix, site: context.named.at } : context, context.inverse);
const shareOf = (opacity: unknown): number => opacity === undefined ? 1 : Math.min(1, Math.max(0, Number(opacity)));
const sameNumbers = (a?: readonly number[], b?: readonly number[]): boolean => a === b || Boolean(a && b && a.every((value, index) => value === b[index]));
/** Whether nothing a shape's uniforms are read from has moved; the atoms' own move by themselves. */
const sameStand = (a: LayerDrawContext, b: LayerDrawContext): boolean => a.time === b.time && a.damping === b.damping && a.matrix === b.matrix && a.scene === b.scene
  && a.named === b.named && a.home === b.home && a.color === b.color && sameNumbers(a.lower, b.lower) && sameNumbers(a.upper, b.upper) && sameNumbers(a.firstCell, b.firstCell)
  && sameNumbers(a.cells, b.cells) && sameNumbers(a.plane?.normal, b.plane?.normal) && sameNumbers(a.plane?.point, b.plane?.point);
const matrixOf = (into: Matrix3, columns: readonly (readonly number[])[]): Matrix3 => into.set(columns[0][0], columns[1][0], columns[2][0], columns[0][1], columns[1][1], columns[2][1], columns[0][2], columns[1][2], columns[2][2]);
const sizes = new WeakMap<object, number>();
function largest(values: ArrayLike<number>): number {
  let most = sizes.get(values);
  if (most === undefined) { most = 0; for (let index = 0; index < values.length; index++) most = Math.max(most, values[index]); sizes.set(values, most); }
  return most;
}
function made(kind: PieceKind, shape: Drawn["shape"], piece: Drawn["piece"]): Drawn {
  const { uniforms } = pieceMaterial(kind, "solid");
  return { kind, piece, geometry: kind === "ribbon" ? ribbonGeometry() : new BufferGeometry(), passes: { solid: null, depth: null, colour: null }, uniforms: { ...uniforms, rowsAhead: { value: null } }, strip: null, painted: null, faint: null, shape, ball: { centre: new Vector3(), radius: 0 } };
}
function textureOf(data: Float32Array, width: number, height: number): DataTexture {
  const texture: Texture & DataTexture = new DataTexture(data, width, height, RGBAFormat, FloatType);
  texture.minFilter = texture.magFilter = NearestFilter; texture.generateMipmaps = false; texture.needsUpdate = true;
  return texture;
}
