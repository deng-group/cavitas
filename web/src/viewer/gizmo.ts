import type { Vec3 } from "../types";

/**
 * The geometry of an orientation gizmo: where its arms and rings are drawn for a
 * view, and which of them a point of it lands on.
 *
 * Two gizmos are built from it. The one in the corner of the scene turns the
 * camera; the one on a cavity's page turns and slides the guest. They are drawn
 * alike and read alike, so the geometry is one module and only what a drag
 * does differs. Every length is in the gizmo's own square of `BOX` units.
 */

export const AXES = [
  { name: "X", color: "#d43f3a", edge: "var(--color-gizmo-light)" },
  { name: "Y", color: "#238b45", edge: "var(--color-gizmo-light)" },
  { name: "Z", color: "#2878c7", edge: "var(--color-gizmo-light)" },
] as const;

/** The gizmo's own square, in the units every number below is written in. */
export const BOX = 112;
export const CENTRE = BOX / 2;
/** How far an arm reaches, and the radii of the axis rings and the roll ring. */
export const REACH = 29;
export const RING = 44;
export const ROLL_RING = 50;
/**
 * The shortest arm drawn as an arrow, in `BOX` units. A shorter one is pointing
 * at the camera rather than across it and is drawn end on (⊙ or ⊗): below this
 * an arrowhead would be the whole arm, a triangle sitting on the origin.
 */
export const SHORTEST_ARM = 8;
/** The same boundary as a planar length, the fraction of the arm the screen sees. */
export const HEAD_ON = SHORTEST_ARM / REACH;
/** How much of an arm its arrowhead may take, so a short arm keeps a shaft. */
export const HEAD_SHARE = 0.35;
/** How near a pointer must come to a handle for that handle to take the drag. */
export const RING_REACH = 7;
export const BALL_REACH = 11;
export const HUB_REACH = 7;
/** How flat a ring may be seen before dragging round it stops meaning anything. */
export const EDGE_ON = 0.12;
/** How many points a ring is drawn and hit-tested from. */
const STEPS = 72;
/** How far a press may travel and still be a click rather than a drag. */
export const SLOP = 4;
/** What a drag right across the gizmo tumbles by, as a half turn. */
export const ORBIT_GAIN = 0.5;
/** The step a held shift snaps a turn to. */
export const SNAP = (15 * Math.PI) / 180;

export const TO_DEGREES = 180 / Math.PI;

/** The two axes whose plane each ring lies in, in the order its turn runs. */
const RING_PLANE = [
  [1, 2],
  [2, 0],
  [0, 1],
] as const;

export const WORLD_AXES: Vec3[] = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];

export interface Arm {
  /** Where the axis points in camera space: x right, y up, z towards the eye. */
  direction: Vec3;
  x: number;
  y: number;
  depth: number;
  planar: number;
  unitX: number;
  unitY: number;
}

interface RingPoint {
  x: number;
  y: number;
  depth: number;
}

export interface Ring {
  points: RingPoint[];
  /** The ring's plane in the gizmo's own 2D, for reading an angle off a drag. */
  basis: { ux: number; uy: number; vx: number; vy: number; det: number };
}

/** What the pointer is over, or what it has taken hold of. */
export type Handle =
  | { kind: "ball"; axis: number; sign: number }
  | { kind: "ring"; axis: number }
  | { kind: "roll" }
  | { kind: "hub" }
  | { kind: "orbit" };

export interface Point {
  x: number;
  y: number;
}

export function sameHandle(left: Handle | null, right: Handle | null): boolean {
  if (!left || !right) return left === right;
  if (left.kind !== right.kind) return false;
  if (left.kind === "ball" && right.kind === "ball") {
    return left.axis === right.axis && left.sign === right.sign;
  }
  if (left.kind === "ring" && right.kind === "ring") return left.axis === right.axis;
  return true;
}

/** The arms of any three world directions, as the view at `view[4..8]` sees them. */
export function armsFor(view: readonly number[], directions: readonly Vec3[]): Arm[] {
  const [qx, qy, qz, qw] = view.slice(4, 8);
  return armsAlong(
    directions.map(([x, y, z]) => {
      // R v by the quaternion sandwich, as `pivot.ts rotate` spells it.
      const tx = 2 * (qy * z - qz * y);
      const ty = 2 * (qz * x - qx * z);
      const tz = 2 * (qx * y - qy * x);
      return [x + qw * tx + (qy * tz - qz * ty), y + qw * ty + (qz * tx - qx * tz), z + qw * tz + (qx * ty - qy * tx)] as Vec3;
    }),
  );
}

/** The three arms, laid out from a view's quaternion at `view[4..8]`. */
export function armsFrom(view: readonly number[]): Arm[] {
  const [qx, qy, qz, qw] = view.slice(4, 8);
  const directions: Vec3[] = [
    [1 - 2 * (qy * qy + qz * qz), 2 * (qx * qy + qw * qz), 2 * (qx * qz - qw * qy)],
    [2 * (qx * qy - qw * qz), 1 - 2 * (qx * qx + qz * qz), 2 * (qy * qz + qw * qx)],
    [2 * (qx * qz + qw * qy), 2 * (qy * qz - qw * qx), 1 - 2 * (qx * qx + qy * qy)],
  ];
  return armsAlong(directions);
}

/** The three arms, laid out from where each axis points in camera space. */
export function armsAlong(directions: readonly Vec3[]): Arm[] {
  return directions.map((direction) => {
    const [screenX, screenY, depth] = direction;
    const planar = Math.hypot(screenX, screenY);
    const head = planar > HEAD_ON;
    return {
      direction,
      x: CENTRE + REACH * screenX,
      y: CENTRE - REACH * screenY,
      depth,
      planar,
      unitX: head ? screenX / planar : 0,
      unitY: head ? -screenY / planar : depth >= 0 ? -1 : 1,
    };
  });
}

/** A circle in the plane of two axes, as the camera currently sees it. */
function ringFor(u: Vec3, v: Vec3): Ring {
  const points: RingPoint[] = [];
  for (let step = 0; step <= STEPS; step += 1) {
    const turn = (2 * Math.PI * step) / STEPS;
    const cos = Math.cos(turn);
    const sin = Math.sin(turn);
    points.push({
      x: CENTRE + RING * (cos * u[0] + sin * v[0]),
      y: CENTRE - RING * (cos * u[1] + sin * v[1]),
      depth: cos * u[2] + sin * v[2],
    });
  }
  // The two in-plane axes as the screen has them, y pointing down as SVG does.
  // Their cross product is the area of the ellipse the circle projects to, and
  // it goes to nothing as the ring turns edge on — which is exactly when a drag
  // around it stops having an angle to give.
  const ux = u[0];
  const uy = -u[1];
  const vx = v[0];
  const vy = -v[1];
  return { points, basis: { ux, uy, vx, vy, det: ux * vy - uy * vx } };
}

/** The ring around each axis, in axis order. */
export function ringsFor(arms: readonly Arm[]): Ring[] {
  return RING_PLANE.map(([first, second]) => ringFor(arms[first].direction, arms[second].direction));
}

/** One half of a ring as a path: the near arc, or the far one behind the scene. */
export function arc(ring: Ring, near: boolean): string {
  let path = "";
  let open = false;
  for (const point of ring.points) {
    if (near !== point.depth >= 0) {
      open = false;
      continue;
    }
    path += `${open ? "L" : "M"}${point.x.toFixed(2)} ${point.y.toFixed(2)} `;
    open = true;
  }
  return path;
}

/** The shorter way round from one angle to the next, so a lap does not spin. */
export function shortest(delta: number): number {
  if (delta > Math.PI) return delta - 2 * Math.PI;
  if (delta < -Math.PI) return delta + 2 * Math.PI;
  return delta;
}

/**
 * What lies under a point of the gizmo.
 *
 * The handles are tried in the order they are reached for rather than the
 * order they are drawn: the hub, where there is one, then an axis end — small
 * targets, asked first, and the far ends only where they are drawn — then the rings, the nearest of which wins, and
 * whatever is left inside them tumbles. A ring seen edge on is skipped, because
 * a drag around a straight line has no angle in it.
 */
export function handleAt(
  arms: readonly Arm[],
  rings: readonly Ring[],
  point: Point,
  { hub = false, backs = true }: { hub?: boolean; backs?: boolean } = {},
): Handle {
  if (hub && Math.hypot(point.x - CENTRE, point.y - CENTRE) <= HUB_REACH) return { kind: "hub" };
  const balls: { handle: Handle; distance: number }[] = [];
  for (let axis = 0; axis < 3; axis += 1) {
    const arm = arms[axis];
    balls.push({
      handle: { kind: "ball", axis, sign: 1 },
      distance: Math.hypot(point.x - arm.x, point.y - arm.y),
    });
    if (backs) balls.push({
      handle: { kind: "ball", axis, sign: -1 },
      distance: Math.hypot(point.x - (2 * CENTRE - arm.x), point.y - (2 * CENTRE - arm.y)),
    });
  }
  const ball = balls.reduce((best, next) => (next.distance < best.distance ? next : best));
  if (ball.distance <= BALL_REACH) return ball.handle;

  const radius = Math.hypot(point.x - CENTRE, point.y - CENTRE);
  const tracks: { handle: Handle; distance: number }[] = [
    { handle: { kind: "roll" }, distance: Math.abs(radius - ROLL_RING) },
  ];
  for (let axis = 0; axis < 3; axis += 1) {
    const ring = rings[axis];
    if (Math.abs(ring.basis.det) < EDGE_ON) continue;
    let nearest = Infinity;
    for (const spot of ring.points) {
      nearest = Math.min(nearest, Math.hypot(point.x - spot.x, point.y - spot.y));
    }
    tracks.push({ handle: { kind: "ring", axis }, distance: nearest });
  }
  const track = tracks.reduce((best, next) => (next.distance < best.distance ? next : best));
  if (track.distance <= RING_REACH) return track.handle;
  return { kind: "orbit" };
}

/** The angle a point stands at around a ring, in the plane that ring lies in. */
export function angleOn(basis: Ring["basis"], point: Point): number {
  const { ux, uy, vx, vy, det } = basis;
  const dx = point.x - CENTRE;
  const dy = point.y - CENTRE;
  // The drag written in the ring's own two directions, by Cramer's rule; the
  // angle is then the one it makes in that plane rather than on the screen,
  // which is what keeps a foreshortened ring turning at the rate it looks like
  // it should.
  return Math.atan2((ux * dy - uy * dx) / det, (dx * vy - dy * vx) / det);
}

/** The angle a point stands at around the gizmo, on the screen itself. */
export function angleRound(point: Point): number {
  return Math.atan2(-(point.y - CENTRE), point.x - CENTRE);
}
