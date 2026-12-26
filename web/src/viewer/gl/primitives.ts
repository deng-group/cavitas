import { htmlBoot } from "../../state/html-boot";
/**
 * Which primitive draws a group's atoms and sticks this frame, where there is
 * no GPU.
 *
 * **Without a GPU a primitive costs about the same whatever its size.**
 * SwiftShader shades a batch of 32 primitives at a time under 4× MSAA, runs
 * triangle setup once per sample, and shades at least one 2×2 block of
 * fragments per primitive. A primitive it clips away still costs its batch
 * slot and its vertices. So an atom under a pixel across costs its two
 * triangles, not its pixel.
 *
 * **Each alternative draws the same picture.**
 * - An atom as a point is the same screen square as its quad, covered by the
 *   same edge functions, so every sample it covers is one the quad covered.
 *   Its size is exact only under an orthographic camera, and it must fit
 *   SwiftShader's largest point, 1,023 px.
 * - A stick as one triangle stands over its quad (`gl/stick-quad.ts`). Its
 *   quad keeps a device pixel to spare, so every sample of a pixel the stick
 *   shades was already covered. The triangle is twice the quad's area, and
 *   past `TRIANGLE_PIXELS` of radius that costs more than the triangle saves.
 *
 * An atom could not be one triangle: its quad fits its disc with nothing to
 * spare, and a larger triangle would cover samples just past the square at the
 * disc's four tangent points.
 *
 * **On a GPU only a stick under `GPU_TRIANGLE_PIXELS` of radius is a
 * triangle.** A GPU pays for the triangle's doubled area once a stick is a
 * pixel wide. Atoms stay quads there: a point whose centre is off screen may be
 * dropped whole by the driver. A benchmark may set
 * `window.__CAVITAS_BOND_PRIMITIVE__` before the page boots to choose the
 * sticks' primitive on any machine (`BondPrimitive`); it never gives a GPU
 * atom points.
 */
import type { Object3D } from "three";
import { TRIANGLE_PIXELS } from "./stick-quad";

/** SwiftShader's largest point, in device pixels (`ALIASED_POINT_SIZE_RANGE`). */
const POINT_PIXELS = 1023;
/** How much wider than its radius an atom's square can be: the sphere quad's own clamp. */
const SPREAD = 8;
/** The drawn stick radius, in device pixels, below which a GPU draws a stick as one triangle. */
export const GPU_TRIANGLE_PIXELS = 1;
/**
 * An atom or bond whose radius is under this many device pixels is not drawn
 * at all, at rest and moving alike, on every machine (`spec/rendering/full-view.md`).
 * The shaders apply it one row at a time; `choose` leaves out a whole mesh
 * under an orthographic camera when its largest row is under it.
 */
export const HIDDEN_PIXELS = 0.5;

/**
 * Which primitive a stick is drawn with. `auto` is the policy above, `quad`
 * always draws the quad, and `thin-triangle` lets the one-triangle stand-in
 * draw every stick under `TRIANGLE_PIXELS` on a GPU too.
 */
export type BondPrimitive = "auto" | "quad" | "thin-triangle";

const BOND_PRIMITIVES: readonly BondPrimitive[] = ["auto", "quad", "thin-triangle"];

export const bondPrimitive: BondPrimitive = (() => {
  const asked = htmlBoot("__CAVITAS_BOND_PRIMITIVE__");
  if (asked === undefined) return "auto";
  if (!BOND_PRIMITIVES.includes(asked as BondPrimitive))
    throw new Error(`__CAVITAS_BOND_PRIMITIVE__ is ${BOND_PRIMITIVES.join(", ")}, not ${JSON.stringify(asked)}`);
  return asked as BondPrimitive;
})();

/**
 * How each stand-in is judged, for a frame drawn at `pixels` device pixels to a
 * world unit (0 under a perspective camera): the atoms' points only without a
 * GPU, and the sticks' triangle below the radius `bondPrimitive` allows.
 */
export interface StandIns {
  points: number;
  triangle: number;
  /** The drawn stick radius, in device pixels, a triangle must stay under. */
  triangleBelow: number;
  /** Device pixels to a world unit for `HIDDEN_PIXELS`, or 0 under a perspective camera, where only the shaders judge. */
  hidden: number;
}

export function standInPixels(pixels: number, software: boolean, bonds: BondPrimitive = bondPrimitive): StandIns {
  const full = software || bonds === "thin-triangle";
  return {
    points: software ? pixels : 0,
    triangle: bonds === "quad" ? 0 : pixels,
    triangleBelow: full ? TRIANGLE_PIXELS : GPU_TRIANGLE_PIXELS,
    hidden: pixels,
  };
}

interface Twin {
  small: Object3D;
  kind: "points" | "triangle";
  /** The largest drawn radius among the rows, in world units. */
  radius: number;
  /** The radius the shaders hold to `HIDDEN_PIXELS`: the largest atom, or the group's bond radius. */
  shown: number;
  /** The most a layer's sizes multiply those radii by. */
  widened?: number;
}

/** Let `small` stand in for `large`, drawing the same rows, whenever it is the cheaper of the two. */
export function twin(large: Object3D, small: Object3D, kind: Twin["kind"], radius: number, shown = radius): void {
  small.visible = false;
  large.userData.twin = { small, kind, radius, shown } satisfies Twin;
}

/** Judge `mesh` and its stand-in at `widened` times their rows' radii. */
export function widenTwin(mesh: Object3D, widened: number): void {
  const twin = mesh.userData.twin as Twin | undefined;
  if (twin) twin.widened = widened;
}

/**
 * Show each twinned mesh under `root` or its stand-in, for a frame drawn at
 * the device pixels to a world unit `standInPixels` gives each kind: 0 for
 * none of that kind.
 */
export function choose(root: Object3D, pixels: StandIns, coverage = 0): void {
  const chosen: Chosen = { bondPrimitive, points: 0, atomQuads: 0, triangles: 0, stickQuads: 0, hidden: 0, coverage };
  root.traverse((object) => {
    const twin = object.userData.twin as Twin | undefined;
    if (!twin) return;
    const scale = pixels[twin.kind];
    const widened = twin.widened ?? 1, across = twin.radius * widened * scale;
    const small = scale > 0 && (twin.kind === "points" ? 2 * SPREAD * across <= POINT_PIXELS : across < pixels.triangleBelow);
    // Kept to a hundredth under the shaders' own test, so a mesh is left out
    // only when every row in it would draw nothing.
    const none = pixels.hidden > 0 && twin.shown * widened * pixels.hidden < HIDDEN_PIXELS * 0.99;
    twin.small.visible = small && !none;
    object.visible = !small && !none;
    if (none) chosen.hidden += 1;
    else if (twin.kind === "points") chosen[small ? "points" : "atomQuads"] += 1;
    else chosen[small ? "triangles" : "stickQuads"] += 1;
  });
  lastChosen = chosen;
}

/** How many twinned meshes the last frame drew with each primitive, and the bond policy it ran under. */
export interface Chosen {
  bondPrimitive: BondPrimitive;
  points: number;
  atomQuads: number;
  triangles: number;
  stickQuads: number;
  /** Meshes left out whole because every row in them is under `HIDDEN_PIXELS`. */
  hidden: number;
  /** Coverage meshes drawn: groups with an atom under `HIDDEN_PIXELS` (`gl/coverage.ts`). */
  coverage: number;
}

let lastChosen: Chosen | null = null;

/** What the last `choose` decided, for a benchmark to confirm the primitive it timed. */
export const chosenPrimitives = (): Chosen | null => lastChosen;
