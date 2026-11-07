import {
  BufferAttribute,
  BufferGeometry,
  DepthTexture,
  FloatType,
  Mesh,
  MeshBasicMaterial,
  Vector4,
  WebGLRenderTarget,
  type Object3D,
  type ShaderMaterial,
  type Texture,
} from "three";
import { depthWindow, PARTS_DEPTH_SLACK } from "./edge-depth";

/**
 * The depth of the edged parts alone, drawn before the scene, for
 * `edge_through="parts"` (`gl/edge-depth.ts` says what it decides).
 *
 * **One pass, hung off the scene it serves.** The scene is drawn by three
 * callers -- a lone canvas, a pane of a shared canvas, and the offscreen target
 * a saved picture is read from -- and the pass has to run before every one of
 * them. So it is not a call any of them makes: an empty mesh at the very front
 * of the opaque list draws nothing and, in `onBeforeRender`, draws the scene
 * again into a depth texture of its own, with the camera looking at
 * `PARTS_DEPTH_LAYER` alone. Only the widened silhouettes live on that layer, so
 * that second draw is the edged parts and nothing else. three keeps a stack of
 * render lists and states for exactly this nesting, and the outer draw carries
 * on afterwards with its own target, viewport and scissor put back.
 *
 * **The texture is the pane's size and is read at the pane's offset**, because
 * `gl_FragCoord` counts from the corner of the framebuffer and a pane draws into
 * a rectangle of a canvas it shares. A target per size is kept, because a
 * progressive refine draws the same scene into a one-pixel probe between full
 * frames and resizing one target back and forth would reallocate it each time.
 */

/** The layer the widened silhouettes are drawn on, and that the scene's own camera never sees. */
export const PARTS_DEPTH_LAYER = 1;

/** More sizes than this in use at once is not a pattern any caller has; the oldest is dropped. */
const KEPT_TARGETS = 4;

export interface PartsDepth {
  /** The empty mesh that runs the pass; hang it under the scene's root. */
  readonly hook: Mesh;
  /**
   * Cut a border material by the parts depth: a fragment nearer the camera than
   * the buffer survives, one behind it is dropped.
   *
   * Edits the fragment shader in place, so it is called once, at build, before
   * the material is first drawn.
   */
  occlude(material: ShaderMaterial): void;
  /** Make a mesh a writer of the parts depth: on its layer only, depth and no colour. */
  writer(mesh: Object3D, material: ShaderMaterial): void;
  dispose(): void;
}

/** What the fragment shader of an occluded border gains, ahead of its own code. */
const DECLARATIONS = /* glsl */ `
uniform highp sampler2D partsDepth;
uniform vec4 partsWindow;
`;

/** Dropped where an edged part stands nearer: read straight after the fragment's own depth. */
const TEST = /* glsl */ `
        {
          ivec2 partsTexel = clamp(ivec2(gl_FragCoord.xy - partsWindow.xy), ivec2(0), ivec2(partsWindow.zw) - 1);
          if (gl_FragDepth > texelFetch(partsDepth, partsTexel, 0).r + ${PARTS_DEPTH_SLACK.toExponential()}) discard;
        }`;

/** The one line every imposter writes its depth with (`gl/imposters.ts`). */
const DEPTH_LINE = /gl_FragDepth = [^;]+;/;

/**
 * Add the parts-depth test to one fragment shader.
 *
 * @param source an imposter's fragment shader.
 * @returns the same shader with the test straight after its depth is written.
 * @throws when the shader writes no `gl_FragDepth`, which means the imposters
 *   changed shape and this would otherwise silently test nothing.
 */
export function withPartsTest(source: string): string {
  if (!DEPTH_LINE.test(source)) throw new Error("parts depth: the fragment shader writes no gl_FragDepth");
  return DECLARATIONS + source.replace(DEPTH_LINE, (line) => line + TEST);
}

export function partsDepthPass(): PartsDepth {
  const targets = new Map<string, WebGLRenderTarget>();
  const depth: { value: Texture | null } = { value: null };
  const window = { value: new Vector4(0, 0, 1, 1) };
  const viewport = new Vector4();

  /** The target for one size, made once and kept while it is in use. */
  function targetFor(width: number, height: number): WebGLRenderTarget {
    const key = `${width}x${height}`;
    let target = targets.get(key);
    if (target) {
      targets.delete(key);
    } else {
      target = new WebGLRenderTarget(width, height, {
        depthBuffer: true,
        stencilBuffer: false,
        depthTexture: new DepthTexture(width, height, FloatType),
      });
    }
    targets.set(key, target);
    if (targets.size > KEPT_TARGETS) {
      const [oldest, dropped] = targets.entries().next().value!;
      targets.delete(oldest);
      dropped.depthTexture?.dispose();
      dropped.dispose();
    }
    return target;
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(9), 3));
  const hook = new Mesh(geometry, new MeshBasicMaterial({ colorWrite: false, depthWrite: false, depthTest: false }));
  hook.frustumCulled = false;
  hook.renderOrder = -1e9;
  hook.onBeforeRender = (renderer, scene, camera) => {
    const previous = renderer.getRenderTarget();
    // The window the rest of this frame is drawn in once the pass hands the canvas back: three rounds the canvas's
    // viewport when it is set but floors it when a render target is left, so at a density that makes it a fraction
    // of a pixel (1200 CSS px at 3.149) the current one is a pixel wider than the frame is drawn, and every ring read
    // its depth a texel off -- where a silhouette's depth falls steeply, half of each border was dropped.
    const drawn = previous
      ? renderer.getCurrentViewport(viewport)
      : renderer.getViewport(viewport).multiplyScalar(renderer.getPixelRatio()).floor();
    const [x, y, width, height] = depthWindow(drawn);
    const target = targetFor(width, height);
    depth.value = target.depthTexture;
    window.value.set(x, y, width, height);
    const clears = renderer.autoClear;
    const seen = camera.layers.mask;
    renderer.setRenderTarget(target);
    renderer.clear(true, true, false);
    renderer.autoClear = false;
    camera.layers.set(PARTS_DEPTH_LAYER);
    try {
      renderer.render(scene, camera);
    } finally {
      camera.layers.mask = seen;
      renderer.autoClear = clears;
      renderer.setRenderTarget(previous);
    }
  };

  return {
    hook,
    occlude(material) {
      material.fragmentShader = withPartsTest(material.fragmentShader);
      material.uniforms.partsDepth = depth;
      material.uniforms.partsWindow = window;
      material.needsUpdate = true;
    },
    writer(mesh, material) {
      material.colorWrite = false;
      material.depthTest = true;
      material.depthWrite = true;
      material.transparent = false;
      material.visible = false;
      mesh.layers.set(PARTS_DEPTH_LAYER);
    },
    dispose() {
      for (const target of targets.values()) {
        target.depthTexture?.dispose();
        target.dispose();
      }
      targets.clear();
      geometry.dispose();
      (hook.material as MeshBasicMaterial).dispose();
    },
  };
}
