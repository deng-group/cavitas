import { Frustum, Matrix4, Sphere, type ShaderMaterial } from "three";
import { FLOOR } from "./budget";
import { LEVEL, MOTION, type DetailContext, type DetailView } from "./detail-context";

/** The least time between two looks while the camera moves, and while only the atoms do, in milliseconds. */
const CAMERA_WAIT = 100;
const ATOMS_WAIT = 1000;

/**
 * Tells `Detail.onPlan` which site bricks the camera sees, for a frame drawn without a plan: WebGPU chooses its rows on the
 * card, and a fetched run still has to know which groups the picture needs (`spec/rendering/frame-cache.md`). A brick is
 * seen with a margin for its atoms' motion, and a scene its plan would draw whole is wanted whole. The look the camera ends on is always taken: one asked for too soon after the
 * last is taken when its wait is over.
 */
export function detailSeen(ctx: DetailContext) {
  const frustum = new Frustum(), modelView = new Matrix4(), clip = new Matrix4(), sphere = new Sphere();
  let seenFrom = "";
  let atomsAt = "";
  let lookedAt = -Infinity;
  let waiting: ReturnType<typeof setTimeout> | undefined;

  /** What a plan would cost with nothing left out. */
  const quads = (): number => ctx.sets.reduce((sum, set) =>
    sum + set.count * set.meshes.filter((mesh) => mesh.visible && (mesh.material as ShaderMaterial).visible).length, 0);

  function look({ budget, floor = FLOOR }: DetailView): void {
    const whole = quads();
    if (whole <= budget || whole <= floor) {
      ctx.handle.onPlan?.(null);
      return;
    }
    ctx.measure();
    frustum.setFromProjectionMatrix(clip);
    const bounds = ctx.siteBounds, levels = new Uint8Array(ctx.siteBricks);
    let every = true;
    for (let brick = 0; brick < ctx.brickSite.length; brick += 1) {
      const at = ctx.brickSite[brick] * 6;
      if (!(bounds[at] <= bounds[at + 3])) continue;
      const offset = ctx.offsets[ctx.brickOffset[brick]];
      const [ex, ey, ez] = [bounds[at + 3] - bounds[at], bounds[at + 4] - bounds[at + 1], bounds[at + 5] - bounds[at + 2]];
      sphere.center.set((bounds[at] + bounds[at + 3]) / 2 + offset[0], (bounds[at + 1] + bounds[at + 4]) / 2 + offset[1], (bounds[at + 2] + bounds[at + 5]) / 2 + offset[2]);
      sphere.radius = Math.sqrt(ex * ex + ey * ey + ez * ez) / 2 + ctx.brickReach[brick] * ctx.widened + MOTION;
      if (frustum.intersectsSphere(sphere)) levels[ctx.brickSite[brick]] = LEVEL.FULL;
      else every = false;
    }
    ctx.handle.onPlan?.(every ? null : levels);
  }

  function seen(view: DetailView): void {
    if (!ctx.handle.onPlan) return;
    const { camera } = view;
    ctx.seal();
    ctx.space.updateWorldMatrix(true, false);
    camera.updateMatrixWorld();
    clip.multiplyMatrices(camera.projectionMatrix, modelView.multiplyMatrices(camera.matrixWorldInverse, ctx.space.matrixWorld));
    const from = clip.elements.join(","), atoms = `${ctx.positions.written.join(",")}|${ctx.brickSite.length}|${ctx.widened}`;
    if (from === seenFrom && atoms === atomsAt) return;
    const left = lookedAt + (from === seenFrom ? ATOMS_WAIT : CAMERA_WAIT) - performance.now();
    clearTimeout(waiting);
    if (left > 0) {
      waiting = setTimeout(() => seen(view), left);
      return;
    }
    seenFrom = from;
    atomsAt = atoms;
    lookedAt = performance.now();
    look(view);
  }

  return { seen, stop: () => clearTimeout(waiting) };
}
