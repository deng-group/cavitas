import {
  BufferAttribute,
  BufferGeometry,
  DataTexture,
  FloatType,
  Mesh,
  NearestFilter,
  type Object3D,
  Points,
  RGBAFormat,
  Vector4,
  type ShaderMaterial,
  type Vector2,
} from "three";
import type { AtomRow, BondRow, Rows } from "../rows";
import { preparationOf } from "./prepared-rows";
import { radiusOrder, rowsByRadius, type RadiusOrder } from "./radius-order";
import { quadPrice, SOFTWARE_QUAD } from "./budget";

/**
 * The rows one imposter mesh draws, as a texture its vertex shader reads.
 *
 * **Nothing here is instanced, and that is the whole of the decision.** A
 * browser with no GPU draws WebGL through SwiftShader, which pays far more for
 * every instance of an instanced draw than for a quad of an ordinary one
 *. So a mesh is a plain draw of
 * six vertices a row, with no vertex buffer at all — each vertex takes its row
 * from `gl_VertexID / 6` and its corner from `gl_VertexID % 6`, and reads the
 * row's fields out of a float texture. Reading them costs nothing measurable
 * on either kind of machine, and the rows cost their own size once rather than
 * six copies of it.
 *
 * **A bond is one quad too, not a box.** A box around a stick is twelve
 * triangles, and on SwiftShader it cost several times a quad. The quad is laid in
 * the plane of the screen over the stick's two end spheres, which contain the
 * stick, so every fragment the stick can own is inside it; the fragment shader
 * solves the same cylinder as before and throws the rest away.
 *
 * The rows deliberately do **not** carry positions. They carry the index of
 * the site each one is, plus the constant lattice offset of the cell it is
 * drawn in, and read the position out of the position texture; `gl/positions.ts`
 * argues that at length. So **every row written here is written once**: a new
 * frame, a tween, a whole trajectory playing — none of it touches a row. Only
 * a change to *which atoms exist* does.
 */

/** The width of a row texture, in texels. The shaders say the same number. */
export const ROW_WIDTH = 2048;
/** Texels an atom row takes: site and offset, radius and colour, alpha, veil and optional sector span. */
export const ATOM_TEXELS = 3;
/** Texels a bond row takes. See `bondTexels`. */
export const BOND_TEXELS = 7;
/** Vertices an atom row is drawn with: two triangles, with no index to share corners. */
export const CORNERS = 6;
/** Vertices a bond row is drawn with when its stick is small: one triangle over the stick's quad (`gl/stick-quad.ts`). */
export const STICK_CORNERS = 3;

/** Vertices each row of a pulled mesh is drawn with. */
export const cornersOf = (mesh: Object3D): number => (mesh.userData.corners as number | undefined) ?? CORNERS;

export type { AtomRow, BondRow } from "../rows";

const red = (packed: number): number => ((packed >> 16) & 255) / 255;
const green = (packed: number): number => ((packed >> 8) & 255) / 255;
const blue = (packed: number): number => (packed & 255) / 255;

function textureShape(texels: number): [number, number] {
  const width = Math.min(ROW_WIDTH, Math.max(1, texels));
  return [width, Math.max(1, Math.ceil(texels / width))];
}

/** Room for `texels` texels at the size their texture is drawn, so packing them needs no second copy. */
function rowBuffer(texels: number): Float32Array {
  const [width, height] = textureShape(texels);
  return new Float32Array(width * height * 4);
}

function rowTexture(texels: Float32Array): DataTexture {
  const [width, height] = textureShape(texels.length / 4);
  const data = texels.length === width * height * 4 ? texels : new Float32Array(width * height * 4);
  if (data !== texels) data.set(texels);
  return nearestTexture(data, width, height);
}

/** A float texture of `data`, read texel by texel. */
function nearestTexture(data: Float32Array, width: number, height: number): DataTexture {
  const made = new DataTexture(data, width, height, RGBAFormat, FloatType);
  made.magFilter = NearestFilter;
  made.minFilter = NearestFilter;
  made.generateMipmaps = false;
  made.needsUpdate = true;
  return made;
}

/**
 * A row texture whose texels are made the first time anything reads them (`image.data`): a draw that uploads them,
 * WebGPU's mirror or the shared row store. A bond group a far view never draws (M2's 1.2 million bonds, 137 MB of
 * texels) then costs the page nothing until a closer view draws it. Its texels are those `texels` would make at once.
 */
function lazyRowTexture(count: number, texels: () => Float32Array): DataTexture {
  const [width, height] = textureShape(count);
  const made = nearestTexture(new Float32Array(0), width, height);
  const image = made.image as { data: Float32Array };
  const settle = (data: Float32Array) => Object.defineProperty(image, "data", { value: data, writable: true, configurable: true, enumerable: true });
  Object.defineProperty(image, "data", {
    configurable: true,
    enumerable: true,
    get: () => (settle(texels()), image.data),
    set: settle,
  });
  return made;
}

/** One texture per group's rows, however many meshes draw them: the rows are walked once. */
const textures = new WeakMap<Rows<unknown>, { texture: DataTexture; owners: number }>();

function drawnFrom<Row>(
  rows: Rows<Row>,
  material: ShaderMaterial,
  texels: (rows: Rows<Row>) => Float32Array,
  vertices: number,
  lazy = false,
): BufferGeometry {
  let entry = textures.get(rows);
  if (!entry) {
    // Rows that came prepared are taken now: another pane of the document may let the shared ones go before this one draws.
    const ready = preparationOf(rows).texels;
    const texture = lazy ? lazyRowTexture(rows.length * BOND_TEXELS, () => ready ?? texels(rows)) : rowTexture(texels(rows));
    entry = { texture, owners: 0 };
    textures.set(rows, entry);
  }
  entry.owners++;
  const { texture } = entry;
  const geometry = new BufferGeometry();
  geometry.setDrawRange(0, vertices);
  const owned = entry;
  let disposed = false;
  const release = () => {
    geometry.removeEventListener("dispose", release);
    if (disposed) return;
    disposed = true;
    if (--owned.owners) return;
    owned.texture.dispose();
    owned.texture.image.data = new Float32Array(0);
    textures.delete(rows);
  };
  geometry.addEventListener("dispose", release);
  material.uniforms.instanceRows.value = texture;
  rowSources.set(texture, rows);
  return geometry;
}

const rowSources = new WeakMap<DataTexture, Rows<unknown>>();
/** The textures whose rows the card alone holds (`gpu/drawer-handle.ts`). */
const onCard = new WeakSet<DataTexture>();
/** `texture`'s page copy let go as the card holds its rows, and its prepared texels with it where they are the same array. */
export function dropRows(texture: DataTexture): void {
  const rows = rowSources.get(texture);
  const prepared = rows && preparationOf(rows);
  if (prepared && prepared.texels === texture.image.data) prepared.texels = undefined;
  texture.image.data = new Float32Array(0);
}
/** `dropRows` where the card gives the rows back when they are asked for (`rowsBack`). */
export function letGoRows(texture: DataTexture): void {
  dropRows(texture);
  onCard.add(texture);
}
/** `texture`'s rows back on the page as `data`, and its prepared texels too where they were let go with them. */
export function rowsBack(texture: DataTexture, data: Float32Array): void {
  texture.image.data = data;
  const rows = rowSources.get(texture);
  if (rows && onCard.delete(texture)) preparationOf(rows).texels ??= data;
}
/** A stick's length where nothing says what it is, Å: a row names the sites it joins, not how far apart they stand. */
const STICK_LENGTH = 1.5;
/** The squares an atom and a stick of this radius are drawn in, Å². */
const atomFootprint = (radius: number): number => 4 * radius * radius;
const stickFootprint = (radius: number): number => 2 * radius * STICK_LENGTH;

/** The area of the squares `texture`'s rows are drawn in, Å², added up as the rows are packed, or once here for rows that came packed. */
export function footprintOf(texture: DataTexture, sticks: boolean): number {
  const rows = rowSources.get(texture);
  if (!rows) return 0;
  const prepared = preparationOf(rows);
  if (prepared.footprint === undefined) {
    const texels = prepared.texels ?? (texture.image.data as Float32Array);
    let area = 0;
    for (let row = 0; row < rows.length; row += 1) {
      area += sticks ? stickFootprint(texels[row * BOND_TEXELS * 4 + 2] ?? 0) : atomFootprint(texels[row * ATOM_TEXELS * 4 + 4] ?? 0);
    }
    prepared.footprint = area;
  }
  return prepared.footprint;
}
/** The coverage pass's list of `rows`, largest radius first (`gl/coverage.ts`): made for whoever sends it to a card, and not kept. */
export function coverageRows(rows: Rows<AtomRow>): Float32Array {
  const coverage = preparationOf(rows).coverage!;
  return coverage.list ?? rowsByRadius(coverage, (take) => rows.forEach((row, at) => take(row.radius, at)));
}
/** What the coverage pass draws of a row texture: how its rows stand by radius, the same object for as long as they do, and their list. */
export function coverageListOf(texture: DataTexture): { order: RadiusOrder; list(): Float32Array } | undefined {
  const rows = rowSources.get(texture) as Rows<AtomRow> | undefined;
  const order = rows && preparationOf(rows).coverage;
  return order && { order, list: () => coverageRows(rows) };
}
/** The coverage pass's list as the texture its WebGL shader reads, four rows a texel, made when that draws it. */
export function coverageTexture(rows: Rows<AtomRow>): DataTexture {
  const texels = Math.ceil(rows.length / 4);
  return lazyRowTexture(texels, () => {
    const data = rowBuffer(texels);
    data.set(coverageRows(rows));
    return data;
  });
}

/** A pulled mesh: two triangles or one a row, or one point a row. */
export type Pulled = Mesh | Points;

const viewport = new Vector4();

/**
 * A stick's quad keeps a device pixel to spare and a point is sized and placed
 * in device pixels, so the shader is told how large one is and where the
 * viewport starts, in whatever it is drawn into: a pane's rectangle of a
 * split's canvas as much as a viewer's own.
 */
export function followViewport(mesh: Pulled, material: ShaderMaterial): void {
  mesh.onBeforeRender = (renderer) => {
    renderer.getCurrentViewport(viewport);
    const pixel = material.uniforms.pixel.value as Vector2;
    const origin = material.uniforms.origin.value as Vector2;
    if (pixel.x === 2 / viewport.z && pixel.y === 2 / viewport.w && origin.x === viewport.x && origin.y === viewport.y) return;
    pixel.set(2 / viewport.z, 2 / viewport.w);
    origin.set(viewport.x, viewport.y);
    material.uniformsNeedUpdate = true;
  };
}

function pulled<Row, Made extends Pulled>(
  rows: Rows<Row>,
  material: ShaderMaterial,
  texels: (rows: Rows<Row>) => Float32Array,
  corners: number,
  make: (geometry: BufferGeometry, material: ShaderMaterial) => Made,
  lazy = false,
): Made {
  const mesh = make(drawnFrom(rows, material, texels, rows.length * corners, lazy), material);
  mesh.userData.corners = corners;
  followViewport(mesh, material);
  // Every row reads its own position out of a texture, so nothing three can
  // measure says where this mesh is.
  mesh.frustumCulled = false;
  return mesh;
}

/** An atom's three texels, the last two numbers of which say where its sectors start in `sectorTexture` and how many. */
function atomTexels(rows: Rows<AtomRow>): Float32Array {
  const prepared = preparationOf(rows);
  if (prepared.texels) return prepared.texels;
  const texels = rowBuffer(rows.length * ATOM_TEXELS);
  const coverage = radiusOrder();
  let sectors = 0;
  let footprint = 0;
  // Written field by field: an array literal a row was a few hundred megabytes of garbage at a million rows.
  rows.forEach((row, at) => {
    prepared.widest = Math.max(prepared.widest ?? 0, row.radius);
    footprint += atomFootprint(row.radius);
    coverage.add(row.radius);
    const base = at * ATOM_TEXELS * 4;
    texels[base] = row.site;
    texels[base + 1] = row.offset[0];
    texels[base + 2] = row.offset[1];
    texels[base + 3] = row.offset[2];
    texels[base + 4] = row.radius;
    texels[base + 5] = red(row.color);
    texels[base + 6] = green(row.color);
    texels[base + 7] = blue(row.color);
    texels[base + 8] = row.alpha;
    texels[base + 9] = row.veil ?? 0;
    texels[base + 10] = sectors;
    texels[base + 11] = row.sectors?.length ?? 0;
    sectors += row.sectors?.length ?? 0;
  });
  prepared.texels = texels;
  prepared.footprint = footprint;
  prepared.coverage = coverage.finish();
  return texels;
}

function sectorTexture(rows: Rows<AtomRow>): DataTexture {
  const prepared = preparationOf(rows);
  if (prepared.sectors) return rowTexture(prepared.sectors);
  const texels: number[] = [];
  rows.forEach((row) => {
    let cumulative = 0;
    for (const sector of row.sectors ?? []) {
      cumulative += sector.fraction;
      texels.push(cumulative, red(sector.color), green(sector.color), blue(sector.color));
    }
  });
  prepared.sectors = new Float32Array(texels);
  return rowTexture(prepared.sectors);
}

/**
 * A bond's seven texels: which sites it joins and how, where each end stands,
 * each end's colour, the guide that fixes a multiple bond's plane, the lane
 * and the stretch of the span it draws, the opaque atoms its ends are buried
 * in, and its veil.
 */
export function bondTexels(rows: Rows<BondRow>): Float32Array {
  const prepared = preparationOf(rows);
  if (prepared.texels) return prepared.texels;
  const texels = rowBuffer(rows.length * BOND_TEXELS);
  let footprint = 0;
  rows.forEach((row, at) => {
    prepared.widest = Math.max(prepared.widest ?? 0, row.radius);
    footprint += stickFootprint(row.radius);
    const guide = row.guideOffset ?? row.offset;
    const base = at * BOND_TEXELS * 4;
    texels[base] = row.start;
    texels[base + 1] = row.end;
    texels[base + 2] = row.radius;
    texels[base + 3] = row.alpha;
    texels[base + 4] = row.offset[0];
    texels[base + 5] = row.offset[1];
    texels[base + 6] = row.offset[2];
    texels[base + 7] = row.lateral ?? 0;
    texels[base + 8] = row.endOffset[0];
    texels[base + 9] = row.endOffset[1];
    texels[base + 10] = row.endOffset[2];
    texels[base + 11] = row.guideSite ?? -1;
    texels[base + 12] = red(row.startColor);
    texels[base + 13] = green(row.startColor);
    texels[base + 14] = blue(row.startColor);
    texels[base + 15] = row.from ?? 0;
    texels[base + 16] = red(row.endColor);
    texels[base + 17] = green(row.endColor);
    texels[base + 18] = blue(row.endColor);
    texels[base + 19] = row.to ?? 1;
    texels[base + 20] = guide[0];
    texels[base + 21] = guide[1];
    texels[base + 22] = guide[2];
    texels[base + 24] = row.startCover ?? 0;
    texels[base + 25] = row.endCover ?? 0;
    texels[base + 26] = row.veil ?? 0;
  });
  prepared.texels = texels;
  prepared.footprint = footprint;
  return texels;
}

const asMesh = (geometry: BufferGeometry, material: ShaderMaterial): Mesh => new Mesh(geometry, material);

/**
 * The index every hardware atom mesh shares, grown to the largest drawn: one copy, whatever the meshes. It grows by
 * doubling, since a mesh keeps the copy it was given and an outgrown copy stays on the card for those. The meshes alone
 * hold it: a page whose viewers are closed keeps no table the size of its largest scene.
 */
let quadIndex: WeakRef<BufferAttribute> | null = null;

function quadIndexFor(rows: number): BufferAttribute {
  const shared = quadIndex?.deref();
  if (shared && shared.count >= rows * CORNERS) return shared;
  const room = Math.max(rows, shared ? (2 * shared.count) / CORNERS : 0);
  const indices = new Uint32Array(room * CORNERS);
  for (let row = 0; row < room; row += 1) {
    const base = row * CORNERS;
    indices[base] = base;
    indices[base + 1] = base + 1;
    indices[base + 2] = base + 2;
    indices[base + 3] = base + 2;
    indices[base + 4] = base + 4;
    indices[base + 5] = base;
  }
  const made = new BufferAttribute(indices, 1);
  quadIndex = new WeakRef(made);
  return made;
}

/**
 * On a GPU, the two triangles of an atom, and of a layer's piece, share their corners through an index: the quad's six slots name four corners
 * (slot 3 is slot 2, slot 5 is slot 0, `QUAD` in `gl/imposters.ts` and `gl/pieces.ts`), so four vertices are worked rather than six, and
 * the triangles, their order and every fragment are the same. Each index is the vertex id the shader already reads
 * its row and corner from, so a draw range, a listed subset and a refined slice keep their units. SwiftShader prices
 * an indexed draw as it priced instancing, so it keeps the plain one (`gl/budget.ts`).
 */
export function shareCorners(mesh: Mesh, rows: () => number): void {
  // Let go before three's own disposal, which would delete the shared index from the card under every other mesh.
  mesh.geometry.addEventListener("dispose", () => mesh.geometry.setIndex(null));
  const fitViewport = mesh.onBeforeRender;
  mesh.onBeforeRender = function (renderer, scene, camera, geometry, material, group) {
    if ((geometry.index?.count ?? 0) < rows() * CORNERS && quadPrice(renderer.getContext()) < SOFTWARE_QUAD) geometry.setIndex(quadIndexFor(rows()));
    fitViewport.call(this, renderer, scene, camera, geometry, material, group);
  };
}

/** The drawn atoms of one group, as one mesh of quads. */
export function atomMesh(rows: Rows<AtomRow>, material: ShaderMaterial): Mesh {
  const mesh = pulled(rows, material, atomTexels, CORNERS, asMesh);
  shareCorners(mesh, () => rows.length);
  if (material.uniforms.sectorRows) {
    const texture = sectorTexture(rows);
    material.uniforms.sectorRows.value = texture;
    mesh.geometry.addEventListener("dispose", () => texture.dispose());
  }
  return mesh;
}

/** The same atoms as one point each, for a `sphereMaterial` made for points (`gl/primitives.ts`). */
export function atomPoints(rows: Rows<AtomRow>, material: ShaderMaterial): Points {
  const points = pulled(rows, material, atomTexels, 1, (geometry, made) => new Points(geometry, made));
  if (material.uniforms.sectorRows) {
    const texture = sectorTexture(rows);
    material.uniforms.sectorRows.value = texture;
    points.geometry.addEventListener("dispose", () => texture.dispose());
  }
  return points;
}

/** The drawn bonds of one group, as one mesh: quads, or one triangle a row (`STICK_CORNERS`) for a `cylinderMaterial` made for them. */
export function bondMesh(rows: Rows<BondRow>, material: ShaderMaterial, corners = CORNERS): Mesh {
  // Its texels are made when first read (`lazyRowTexture`): nothing on the page reads a bond's coverage before then.
  return pulled(rows, material, bondTexels, corners, asMesh, true);
}

/** The rows `mesh` draws drawn again with `material`, which reads the uniforms of `mesh`'s own. */
export function secondPassOf(mesh: Mesh, material: ShaderMaterial): Mesh {
  const rows = rowSources.get(material.uniforms.instanceRows.value as DataTexture)!;
  const made = pulled(rows, material, () => new Float32Array(0), CORNERS, asMesh);
  shareCorners(made, () => rows.length);
  made.renderOrder = mesh.renderOrder;
  return made;
}

/**
 * A list of row indices, four to a texel of a float texture.
 *
 * Sized once for every row the set has, and uploaded only as far as the
 * frame's list reaches: three uploads part of a texture only by rows of RGBA
 * texels, which is why four indices share one.
 */
export interface RowList {
  texture: DataTexture;
  data: Float32Array;
  count: number;
}

export function listOf(capacity: number): RowList {
  const width = ROW_WIDTH;
  const height = Math.max(1, Math.ceil(capacity / 4 / width));
  const data = new Float32Array(width * height * 4);
  const texture = new DataTexture(data, width, height, RGBAFormat, FloatType);
  texture.magFilter = NearestFilter;
  texture.minFilter = NearestFilter;
  texture.generateMipmaps = false;
  return { texture, data, count: 0 };
}

/** Send the first `count` entries, a texture row at a time. */
export function sendList(list: RowList, count: number): void {
  list.count = count;
  const row = ROW_WIDTH * 4;
  for (let start = 0; start < count; start += row) list.texture.addUpdateRange(start, row);
  list.texture.needsUpdate = true;
}
