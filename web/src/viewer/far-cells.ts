/**
 * The cell under study baked into a periodic medium, for the far copies of a large repeat while the view moves
 * (`spec/rendering/full-view.md`, "Far cells as one volume"; `gpu/far-volume.ts` marches it).
 *
 * The cell's fractional box is cut into `n`^3 voxels, twice: the solid (atoms and sticks), and the see-through (cavity
 * markers and walls). Each voxel holds how much a ray crossing it is stopped, per $\mathrm{\AA}$ (its extinction), and
 * the colour of what stops it. The far copies are drawn as the near ones are: the first solid a ray meets hides what
 * is behind it, and is laid at the copies' opacity over what is in front; the see-through lies over both. A body of surface area $S$ in a volume $V$ is met
 * by a straight line at the rate $S / 4V$ per unit of length, averaged over the line's directions (Cauchy's formula):
 * $\pi r^2 / V$ for a sphere, $\pi \rho l / 2V$ for a stick. A body drawn at opacity $\alpha$ stops that share of the
 * rays that meet it, so its extinction is the rate times $\alpha$. The far copies then thin out with depth as the real
 * ones do on average. Each body is spread over the voxels around it by its distance to their centres (trilinear,
 * wrapped across the cell's faces as the lattice repeats it). An empty voxel is 0.
 */

/** Voxels along each axis of the cell. */
export const FAR_MEDIUM_VOXELS = 8;
/**
 * The share of its own colour a far atom or stick, a few pixels across, reads at in the resting picture of a large
 * repeat: well under the soft light's mean over a lit disc (0.86), as such a small body is mostly edge and lies
 * between its neighbours. Matched to that picture, not derived.
 */
const MEAN_LIGHT = 0.5;
/** A region's or channel's wall as the region shader lights it: 0.7 of its colour at the soft light's mean over a surface. */
const WALL_SHADE = 0.6;
/** How much white a region's wall seen from inside is mixed with, and the soft light's mean over a surface. */
const BACK_WHITE = 0.55;
const MEAN_SOFT = 0.86;
/**
 * The share of its crossings a far density surface shows at in the resting picture, whose density march gives a far
 * cell's surfaces at the copies' share and stops once revealed. Matched to that picture, not derived.
 */
const DENSITY_SHARE = 0.12;
/** A surface traced along a voxel grid's faces is this much larger than the surface it follows, on average over its directions. */
const STAIRCASE = 1.5;

type Vec = readonly [number, number, number];
type Half = 0 | 1 | 2;

export interface FarBall {
  centre: Vec;
  radius: number;
  /** 0xRRGGBB. */
  color: number;
  alpha: number;
  /** A see-through shell (a cavity marker), drawn at its own colour and opacity, not shaded as an atom is. */
  shell?: boolean;
}

/** The part of a stick that shows, between the two atoms' surfaces; each half in its own atom's colour. */
export interface FarStick {
  start: Vec;
  end: Vec;
  radius: number;
  startColor: number;
  endColor: number;
  alpha: number;
}

/** A wall drawn over the cell's region grid: the label grid, `shape` points a side, row-major with the first axis slowest. */
export interface FarWalls {
  labels: ArrayLike<number>;
  shape: Vec;
  /** The colour and opacity of the side that a label draws, or null for one drawn as empty. */
  paint: (label: number) => { color: number; alpha: number } | null;
  /** A region's wall where the ray leaves it is drawn lighter: `BACK_WHITE` of white in its colour, under the light. */
  lighterBack?: boolean;
}

/**
 * One triangle of a see-through surface: a coordination polyhedron's, entered from outside; or, `overlay`, a density
 * surface's, crossed both ways and laid over everything else as the density is.
 */
export interface FarFace {
  centre: Vec;
  area: number;
  color: number;
  alpha: number;
  overlay?: boolean;
}

/** rgb the colour (0 to 1), a the extinction per $\mathrm{\AA}$, for each voxel, x fastest: the solid's `n`^3, the see-through's, then the overlay's. */
export function bakeMedium(rows: readonly (readonly number[])[], balls: readonly FarBall[], sticks: readonly FarStick[],
  walls: FarWalls | null, faces: readonly FarFace[] = [], n = FAR_MEDIUM_VOXELS): Float32Array {
  const medium = new Float32Array(3 * n * n * n * 4);
  const inverse = invert(rows);
  const voxelVolume = Math.abs(determinant(rows)) / n ** 3;
  /** `half`: 0 the solid, 1 the see-through, 2 the overlay. */
  const add = (fractional: readonly number[], color: number, rate: number, shade: number, half: Half = 0) => {
    const red = ((color >> 16) & 255) / 255 * shade, green = ((color >> 8) & 255) / 255 * shade, blue = (color & 255) / 255 * shade;
    const base = [0, 1, 2].map((axis) => fractional[axis] * n - 0.5);
    const floor = base.map(Math.floor);
    for (let corner = 0; corner < 8; corner += 1) {
      let weight = rate / voxelVolume;
      const index = [0, 0, 0];
      for (let axis = 0; axis < 3; axis += 1) {
        const up = (corner >> axis) & 1, part = base[axis] - floor[axis];
        weight *= up ? part : 1 - part;
        index[axis] = wrap(floor[axis] + up, n);
      }
      if (weight <= 0) continue;
      const at = 4 * (((index[2] + half * n) * n + index[1]) * n + index[0]);
      medium[at] += red * weight; medium[at + 1] += green * weight; medium[at + 2] += blue * weight; medium[at + 3] += weight;
    }
  };
  for (const ball of balls) {
    add(toFractional(inverse, ball.centre), ball.color, Math.PI * ball.radius ** 2 * ball.alpha, ball.shell ? 1 : MEAN_LIGHT, ball.shell ? 1 : 0);
  }
  const step = Math.cbrt(voxelVolume) / 2;
  for (const stick of sticks) {
    const length = Math.hypot(stick.end[0] - stick.start[0], stick.end[1] - stick.start[1], stick.end[2] - stick.start[2]);
    if (length <= 0) continue;
    const pieces = Math.max(2, 2 * Math.ceil(length / step / 2));
    const rate = Math.PI * stick.radius * (length / pieces) / 2 * stick.alpha;
    for (let piece = 0; piece < pieces; piece += 1) {
      const t = (piece + 0.5) / pieces;
      const point = [0, 1, 2].map((axis) => stick.start[axis] + (stick.end[axis] - stick.start[axis]) * t);
      add(toFractional(inverse, point), t < 0.5 ? stick.startColor : stick.endColor, rate, MEAN_LIGHT);
    }
  }
  if (walls) addWalls(rows, walls, add);
  for (const face of faces) {
    if (face.overlay) add(toFractional(inverse, face.centre), face.color, face.area / 2 * face.alpha * DENSITY_SHARE, WALL_SHADE, 2);
    else add(toFractional(inverse, face.centre), face.color, face.area / 4 * face.alpha, MEAN_LIGHT, 1);
  }
  for (let at = 0; at < medium.length; at += 4) {
    const extinction = medium[at + 3];
    if (extinction > 0) for (let channel = 0; channel < 3; channel += 1) medium[at + channel] /= extinction;
  }
  return medium;
}

/**
 * Each face between two grid points of different labels, as a wall of the side whose label is drawn. A ray crosses a
 * closed wall of area $A$ at the rate $A / 2V$, entering and leaving, and the region shader draws both crossings.
 */
function addWalls(rows: readonly (readonly number[])[], walls: FarWalls,
  add: (fractional: readonly number[], color: number, rate: number, shade: number, half: Half) => void): void {
  const [n0, n1, n2] = walls.shape;
  const sizes = [n0, n1, n2];
  const faceArea = [0, 1, 2].map((axis) => {
    const [u, v] = [0, 1, 2].filter((other) => other !== axis);
    return norm(cross(scaled(rows[u], 1 / sizes[u]), scaled(rows[v], 1 / sizes[v]))) / STAIRCASE;
  });
  const label = (a: number, b: number, c: number) => walls.labels[(wrap(a, n0) * n1 + wrap(b, n1)) * n2 + wrap(c, n2)];
  for (let a = 0; a < n0; a += 1) for (let b = 0; b < n1; b += 1) for (let c = 0; c < n2; c += 1) {
    const here = label(a, b, c);
    for (let axis = 0; axis < 3; axis += 1) {
      const next = label(a + (axis === 0 ? 1 : 0), b + (axis === 1 ? 1 : 0), c + (axis === 2 ? 1 : 0));
      if (next === here) continue;
      const face = [(a + 0.5) / n0, (b + 0.5) / n1, (c + 0.5) / n2];
      face[axis] += 0.5 / sizes[axis];
      for (const side of [here, next]) {
        const fill = walls.paint(side);
        if (!fill) continue;
        if (!walls.lighterBack) { add(face, fill.color, faceArea[axis] / 2 * fill.alpha, WALL_SHADE, 1); continue; }
        add(face, fill.color, faceArea[axis] / 4 * fill.alpha, WALL_SHADE, 1);
        add(face, lighter(fill.color), faceArea[axis] / 4 * fill.alpha, MEAN_SOFT, 1);
      }
    }
  }
}

const wrap = (index: number, n: number): number => ((index % n) + n) % n;
const lighter = (color: number): number => {
  const channel = (shift: number) => Math.round(((color >> shift) & 255) * (1 - BACK_WHITE) + 255 * BACK_WHITE);
  return (channel(16) << 16) | (channel(8) << 8) | channel(0);
};
const scaled = (v: readonly number[], s: number): number[] => [v[0] * s, v[1] * s, v[2] * s];
const cross = (a: readonly number[], b: readonly number[]): number[] => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (v: readonly number[]): number => Math.hypot(v[0], v[1], v[2]);
const determinant = (m: readonly (readonly number[])[]): number => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1])
  - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);

function toFractional(inverse: number[][], point: readonly number[]): number[] {
  return [0, 1, 2].map((axis) => point[0] * inverse[0][axis] + point[1] * inverse[1][axis] + point[2] * inverse[2][axis]);
}

/** The inverse of the matrix whose rows are the lattice vectors: a point's row times it is its fractional coordinates. */
function invert(m: readonly (readonly number[])[]): number[][] {
  const [a, b, c] = m;
  const det = determinant(m);
  return [
    [(b[1] * c[2] - b[2] * c[1]) / det, (a[2] * c[1] - a[1] * c[2]) / det, (a[1] * b[2] - a[2] * b[1]) / det],
    [(b[2] * c[0] - b[0] * c[2]) / det, (a[0] * c[2] - a[2] * c[0]) / det, (a[2] * b[0] - a[0] * b[2]) / det],
    [(b[0] * c[1] - b[1] * c[0]) / det, (a[1] * c[0] - a[0] * c[1]) / det, (a[0] * b[1] - a[1] * b[0]) / det],
  ];
}
