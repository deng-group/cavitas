import {
  Color,
  GLSL3,
  Mesh,
  NearestFilter,
  NoBlending,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  SRGBColorSpace,
  WebGLRenderTarget,
  type Camera,
  type Object3D,
  type WebGLRenderer,
} from "three";
import { cornersOf } from "./instances";
import type { Detail } from "./detail";
import { floatsBeforeUpload } from "./packed-textures";

/**
 * The whole picture, drawn over several frames once the hand has rested.
 *
 * A frame over budget is drawn at less than full detail so that it can be on
 * time (`gl/detail.ts`). When nothing asks for a frame any more, this draws the
 * scene as it stands at full detail — but never in one frame the machine
 * cannot afford, because a hand coming back to a frozen page is the stall the
 * whole design exists to avoid. So the full draw is cut into slices of the
 * budget, one a frame, into a render target that keeps its colour, depth and
 * stencil between them; when the last slice is in, the target is copied to the
 * canvas in one go. Until then the canvas keeps the budgeted picture, and any
 * frame asked for in between abandons the refinement.
 *
 * **The slices add up to the one-pass picture exactly.** The order three draws
 * the scene in is read once, from a pass that draws nothing (every sliced mesh
 * at zero rows, into one pixel), and the slices walk that order: each frame
 * draws the next run of it, a mesh cut part way through its rows at either end.
 * So every primitive is drawn once, in the same order and against the same
 * buffers as a single frame would have drawn it — a translucent layer still
 * lands after everything opaque, and a stencil mark before the edge cut from
 * it.
 */

export interface Refiner {
  /** The frame just drawn was not the whole picture: draw it once the page is quiet. */
  schedule(): void;
  /** Something asked for a frame: whatever was being refined is out of date. */
  cancel(): void;
  dispose(): void;
}

/** Frames with nothing drawn before the refinement starts. */
const QUIET_FRAMES = 2;

/** What a refinement needs of a scene's detail: its sliced meshes, and a way to draw every row. */
export type Refinable = Pick<Detail, "meshes" | "full">;

type Drawable = Object3D & { isMesh?: boolean; isPoints?: boolean; isLine?: boolean; isSprite?: boolean };

export function refinerFor(
  webgl: WebGLRenderer,
  scene: Scene,
  camera: () => Camera,
  details: () => Iterable<Refinable>,
  budget: () => number,
  surface: {
    /** The pixels the viewer draws into. */
    size(): { width: number; height: number };
    /** The pane's own clear colour, independent of the last pane the shared renderer drew. */
    ground?(): { color: string; alpha: number };
    /** Put the finished picture where the viewer's picture goes. */
    present(copied: Scene, onto: Camera): void;
  },
): Refiner {
  let pending = 0;
  let target: WebGLRenderTarget | null = null;
  const probe = new WebGLRenderTarget(1, 1);

  const copy = new ShaderMaterial({
    glslVersion: GLSL3,
    blending: NoBlending,
    depthTest: false,
    depthWrite: false,
    uniforms: { source: { value: null } },
    // By the quad's own coordinates rather than the fragment's, so the copy is
    // exact wherever on its canvas the viewer's picture stands: a pane of a
    // split page draws into its own rectangle of the page's.
    vertexShader: /* glsl */ `
      out vec2 vUv;
      void main() { vUv = uv; gl_Position = vec4(position.xy * 2.0, 0.0, 1.0); }
    `,
    fragmentShader: /* glsl */ `
      uniform highp sampler2D source;
      in vec2 vUv;
      out vec4 fragment;
      void main() { fragment = texture(source, vUv); }
    `,
  });
  const copyScene = new Scene();
  const copyQuad = new Mesh(new PlaneGeometry(1, 1), copy);
  copyQuad.frustumCulled = false;
  copyScene.add(copyQuad);
  const copyCamera = new OrthographicCamera();

  function wait(then: () => void, frames: number): void {
    pending = window.requestAnimationFrame(() => {
      if (frames > 1) wait(then, frames - 1);
      else {
        pending = 0;
        then();
      }
    });
  }

  function leaves(): Drawable[] {
    const found: Drawable[] = [];
    scene.traverse((object) => {
      const drawn = object as Drawable;
      if (drawn.isMesh || drawn.isPoints || drawn.isLine || drawn.isSprite) found.push(drawn);
    });
    return found;
  }

  /** The order three draws the scene in, and what each drawn thing costs. */
  function order(sliced: Set<Object3D>): { object: Drawable; rows: number }[] {
    const drawn: { object: Drawable; rows: number }[] = [];
    const every = leaves();
    const kept = every.map((object) => ({ object, hook: object.onBeforeRender }));
    const ranges = new Map<Object3D, number>();
    for (const object of sliced) {
      const geometry = (object as Mesh).geometry;
      ranges.set(object, geometry.drawRange.count);
      geometry.setDrawRange(0, 0);
    }
    for (const object of every) {
      object.onBeforeRender = () => {
        drawn.push({ object, rows: sliced.has(object) ? ranges.get(object)! / cornersOf(object) : 1 });
      };
    }
    const was = webgl.getRenderTarget();
    webgl.setRenderTarget(probe);
    floatsBeforeUpload(scene);
    webgl.render(scene, camera());
    webgl.setRenderTarget(was);
    for (const { object, hook } of kept) object.onBeforeRender = hook;
    for (const [object, count] of ranges) (object as Mesh).geometry.setDrawRange(0, count);
    return drawn;
  }

  function refine(): void {
    const sliced = new Set<Object3D>();
    for (const detail of details()) {
      detail.full();
      for (const mesh of detail.meshes) sliced.add(mesh);
    }
    const sequence = order(sliced);
    const total = sequence.reduce((sum, step) => sum + step.rows, 0);
    const { width, height } = surface.size();
    if (!target || target.width !== width || target.height !== height) {
      target?.dispose();
      target = new WebGLRenderTarget(width, height, { samples: 4, stencilBuffer: true, depthBuffer: true });
      // Drawn into as if it were the screen: three encodes its own materials'
      // output (the badges) for the target's colour space only on a target it
      // takes for a display's. The storage is named outright, because the
      // multisampled buffer would otherwise be sRGB and the texture it resolves
      // into linear, and a blit between the two is refused. So the copy carries
      // exactly the bytes a direct draw would have left.
      target.texture.colorSpace = SRGBColorSpace;
      target.texture.internalFormat = "RGBA8";
      target.texture.minFilter = NearestFilter;
      target.texture.magFilter = NearestFilter;
      (target as WebGLRenderTarget & { isXRRenderTarget: boolean }).isXRRenderTarget = true;
    }
    const every = leaves();
    const shown = every.map((object) => object.visible);
    let done = 0;

    const slice = (): void => {
      // Whole rows: a budget is a learned real number, and a slice that ended
      // part way through a row would hand the draw a vertex count that is not
      // a whole number of quads, which strings the next rows' corners together.
      const reach = done + Math.max(1, Math.floor(budget()));
      let at = 0;
      for (const object of every) object.visible = false;
      const cut: { object: Mesh; count: number }[] = [];
      for (const { object, rows } of sequence) {
        const start = at;
        at += rows;
        if (at <= done || start >= reach) continue;
        object.visible = true;
        if (sliced.has(object)) {
          const mesh = object as Mesh;
          const first = Math.max(done, start) - start;
          const last = Math.min(reach, at) - start;
          cut.push({ object: mesh, count: mesh.geometry.drawRange.count });
          mesh.geometry.setDrawRange(first * cornersOf(mesh), (last - first) * cornersOf(mesh));
        }
      }
      const clears = webgl.autoClear;
      webgl.autoClear = done === 0;
      const ground = done === 0 ? surface.ground?.() : undefined;
      const clearColor = ground ? webgl.getClearColor(new Color()) : null;
      const clearAlpha = ground ? webgl.getClearAlpha() : 0;
      try {
        webgl.setRenderTarget(target);
        if (ground) webgl.setClearColor(ground.color, ground.alpha);
        floatsBeforeUpload(scene);
        webgl.render(scene, camera());
      } finally {
        webgl.setRenderTarget(null);
        webgl.autoClear = clears;
        if (clearColor) webgl.setClearColor(clearColor, clearAlpha);
      }
      for (const { object, count } of cut) object.geometry.setDrawRange(0, count);
      every.forEach((object, index) => (object.visible = shown[index]));
      done = reach;
      if (done < total) {
        wait(slice, 1);
        return;
      }
      copy.uniforms.source.value = target!.texture;
      surface.present(copyScene, copyCamera);
    };
    slice();
  }

  return {
    schedule(): void {
      this.cancel();
      wait(refine, QUIET_FRAMES);
    },
    cancel(): void {
      if (pending) window.cancelAnimationFrame(pending);
      pending = 0;
    },
    dispose(): void {
      this.cancel();
      target?.dispose();
      probe.dispose();
      copy.dispose();
      copyQuad.geometry.dispose();
    },
  };
}
