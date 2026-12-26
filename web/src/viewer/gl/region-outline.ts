import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DepthTexture,
  GLSL3,
  HalfFloatType,
  Mesh,
  MeshBasicMaterial,
  NearestFilter,
  NormalBlending,
  ShaderMaterial,
  UnsignedByteType,
  UnsignedShortType,
  Vector3,
  Vector4,
  WebGLRenderTarget,
  type Camera,
  type Scene,
  type WebGLRenderer,
} from "three";
import { channels } from "../../lib/color";
import { depthWindow } from "./edge-depth";
import { FOG } from "./imposters";

/**
 * The mark regions' outline, found on the screen as a drawing outlines a 3-D shape (`spec/rendering/marks.md`).
 *
 * The screen-space edge detection molecular viewers use (ChimeraX's silhouettes, Mol*'s outline pass), after Saito and
 * Takahashi's lines from discontinuities in screen buffers (SIGGRAPH '90, doi:10.1145/97880.97901):
 *
 * 1. **A surface buffer.** Before the line is drawn, the regions are marched once more on `REGION_SURFACE_LAYER` (each
 *    cell's surface mesh, `RegionDraw.lay`), with no shading, no far side and no gradient, into two attachments: a
 *    half-float one holding at each pixel the nearest surface's region numbers on the step's two frames, its view
 *    depth and whether it is wall or cut face, and a byte one holding the line's own colour (the surface's darkened,
 *    fogged) and fade, beside a 16-bit depth buffer -- 14 bytes a pixel, over the regions' box on screen rather than
 *    the window (a float target of four channels twice, window-wide, was 36). Depth-tested in
 *    a buffer of its own, so the nearest of every cell, and of a set leaving beside the set arriving, is the one kept.
 *    The step's crossing is the same at every pixel, so it is a uniform, not a channel.
 * 2. **One screen pass** over the regions' box on screen, widened by the line: each pixel is compared with taps on
 *    three rings out to half the width. A hit against a miss is a silhouette, two region numbers a boundary (crossed
 *    from one frame's to the next's as the colour is), wall against cut face a cut edge, and a depth jump that a
 *    plane through the pixel does not explain -- the second difference across it, so a surface at a grazing angle is
 *    not lined, the artefact ChimeraX's `depthJump` is tuned against -- a fold. The nearer surface owns the edge: the
 *    line takes its depth, so an atom in front hides it, and its colour; it reaches outside a silhouette as well as in.
 *
 * **The fill reads it too.** The buffer is made just before the regions' fill is drawn (an empty hook mesh ordered
 * ahead of them), so the fill starts each ray at the nearest surface it holds instead of marching the empty space in
 * front, and a ray that meets nothing is done at once: the second march is paid back by the first. The line's own
 * mesh, drawn after the fill, turns the reading off again, so a draw that never made the buffer never reads it.
 *
 * **One hook, every caller**, as `gl/volume-layer.ts`: the pass is a mesh's own `onBeforeRender`, so a lone canvas, a
 * pane of a shared canvas, a tiled still and every played frame draw the line with it. Nothing is allocated a frame,
 * and no buffer is held while no outline is drawn.
 */

/**
 * The outline of the regions on the screen: every edge a drawing of the surface would line (`edges`: silhouette,
 * boundary between two regions, fold, cut edge) or the silhouette and boundaries alone.
 */
export interface RegionOutline {
  edges: boolean;
  /** Whether a wall is also lined where it turns sharply, as at the rim of an opening (`surface-shading.ts`). */
  creases: boolean;
  /** CSS pixels across, centred on the edge. */
  width: number;
  /** One colour for every line, or null for each surface's own colour darkened. */
  color: string | null;
  opacity: number;
}

/** The layer the regions are marched on for the outline's surface buffer; the scene's own camera never sees it. */
export const REGION_SURFACE_LAYER = 3;

/**
 * The surface buffer as the regions' fill reads it: whether it was made for the draw in progress, the buffer, and the
 * window it was made for. The fill starts each ray at the nearest surface it holds (`gl/region-layer.ts`).
 */
export interface SurfaceSlots {
  regionSkip: { value: number };
  regionSurfaces: { value: unknown };
  regionWindow: { value: Vector4 };
}

/** The surface buffer is made just before the regions are drawn, so their fill can read it, and the line just after. */
const SURFACE_ORDER = 29;
const OUTLINE_ORDER = 31;
/** The surface buffer grows in steps of this many pixels, so a box turning on screen does not reallocate it each frame. */
const TARGET_STEP = 128;
/**
 * A depth jump not explained by a plane is a fold when it is at least this many march steps (half a grid spacing
 * each), plus a share of the distance: below it, the smoothed field's own relief.
 */
const FOLD_STEPS = 4;
const FOLD_SHARE = 0.02;

export class RegionOutlinePass {
  /** Draws nothing; makes the surface buffer before the regions are drawn. */
  readonly hook: Mesh;
  /** The line. */
  readonly mesh: Mesh;
  readonly slots: SurfaceSlots = {
    regionSkip: { value: 0 },
    regionSurfaces: { value: null },
    regionWindow: { value: new Vector4(0, 0, 1, 1) },
  };
  private readonly material: ShaderMaterial;
  private readonly geometry = new BufferGeometry();
  /** The surface buffer: the regions' box on screen, not the window, rounded up to \`TARGET_STEP\`. */
  private target: WebGLRenderTarget | null = null;
  private readonly viewport = new Vector4();
  private readonly corner = new Vector3();
  private readonly clearColor = new Color();
  private usable: boolean | null = null;
  private style: RegionOutline | null = null;
  /** The surface meshes of every set of regions on screen, and the cell corners each stands on. */
  private surfaces: Mesh[] = [];
  private corners: Vector3[] = [];
  /** The fog the regions are drawn in and the step they stand on, read from the arriving set's material at each draw. */
  private source: ShaderMaterial | null = null;

  constructor() {
    // Stood on the regions' box by a uniform: a mesh's attributes are sent before its scene is drawn, so one set while the buffer is made would be a picture late.
    this.geometry.setAttribute("position", new BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 0, 1, 1, 0, 0, 1, 0]), 3));
    this.material = new ShaderMaterial({
      glslVersion: GLSL3,
      transparent: true,
      depthTest: true,
      depthWrite: false,
      blending: NormalBlending,
      uniforms: {
        surfaces: { value: null },
        tones: { value: null },
        window: { value: new Vector4(0, 0, 1, 1) },
        box: { value: new Vector4() },
        radius: { value: 1 },
        folds: { value: 1 }, cutEdges:{value:0},
        foldDepth: { value: 1 },
        lineColour: { value: new Vector3(0, 0, 0) },
        ownColour: { value: 0 },
        lineOpacity: { value: 1 },
        across: { value: 0 },
        fogColor: { value: new Vector3(1, 1, 1) },
        fogLevel: { value: 0 },
        fogNear: { value: 0 },
        fogFar: { value: 1 },
      },
      vertexShader: /* glsl */ `uniform vec4 box; void main() { gl_Position = vec4(mix(box.xy, box.zw, position.xy), 0.0, 1.0); }`,
      fragmentShader: /* glsl */ `
        ${FOG}
        uniform mat4 projectionMatrix;
        uniform highp sampler2D surfaces;
        uniform highp sampler2D tones;
        uniform vec4 window;
        uniform float radius;
        uniform float folds;
        uniform float cutEdges;
        uniform float foldDepth;
        uniform vec3 lineColour;
        uniform float ownColour;
        uniform float lineOpacity;
        uniform float across;
        out vec4 fragment;

        vec4 surfaceAt(ivec2 p) {
          return texelFetch(surfaces, clamp(p, ivec2(0), ivec2(window.zw) - 1), 0);
        }

        // How strongly an edge lies between this pixel's surface c and its neighbour q, o being the neighbour on the
        // other side of c. A surface is (region on the first frame, on the second, view depth, kind).
        float edgeBetween(vec4 c, vec4 q, vec4 o) {
          bool here = c.a > 0.5;
          bool there = q.a > 0.5;
          if (here != there) return 1.0;
          if (!here) return 0.0;
          // Two regions: each frame's numbers, crossed over the step.
          float firstApart = abs(c.r - q.r) > 0.5 ? 1.0 : 0.0;
          float secondApart = abs(c.g - q.g) > 0.5 ? 1.0 : 0.0;
          float apart = mix(firstApart, secondApart, across);
          if(cutEdges>0.5 && abs(c.a-q.a)>0.5)return 1.0;
          if (folds < 0.5) return apart;
          // A face the cell box cuts open, against the wall.
          if (abs(c.a - q.a) > 0.5) return 1.0;
          // A fold: the depth jumps, and not as a plane through this pixel would.
          float jump = abs(q.b - c.b);
          float bend = o.a > 0.5 ? abs(q.b + o.b - 2.0 * c.b) : jump;
          float fold = min(jump, bend) > foldDepth + ${FOLD_SHARE.toFixed(3)} * min(c.b, q.b) ? 1.0 : 0.0;
          return max(apart, fold);
        }

        void main() {
          ivec2 p = ivec2(gl_FragCoord.xy - window.xy);
          vec4 c = surfaceAt(p);
          float inner = 0.0;
          float outer = 0.0;
          float nearest = 1e30;
          ivec2 owner = p;
          vec2 ways[4] = vec2[4](vec2(1.0, 0.0), vec2(0.70710678, 0.70710678), vec2(0.0, 1.0), vec2(-0.70710678, 0.70710678));
          // One ring a device pixel of radius, at most three: a thin line's rings would round onto the same pixels.
          int rings = clamp(int(ceil(radius)), 1, 3);
          for (int ring = 1; ring <= 3; ring++) {
            if (ring > rings) break;
            float reach = max(radius * float(ring) / float(rings), ring == rings ? 1.0 : 0.5);
            for (int k = 0; k < 4; k++) {
              ivec2 d = ivec2(round(ways[k] * reach));
              if (d == ivec2(0)) continue;
              vec4 q = surfaceAt(p + d);
              vec4 o = surfaceAt(p - d);
              float ahead = edgeBetween(c, q, o);
              float behind = edgeBetween(c, o, q);
              if (ring < rings) inner = max(inner, max(ahead, behind));
              else outer += ahead + behind;
              // The nearer of the two surfaces an edge lies between owns it.
              if (ahead > 0.0) {
                if (c.a > 0.5 && c.b < nearest) { nearest = c.b; owner = p; }
                if (q.a > 0.5 && q.b < nearest) { nearest = q.b; owner = p + d; }
              }
              if (behind > 0.0) {
                if (c.a > 0.5 && c.b < nearest) { nearest = c.b; owner = p; }
                if (o.a > 0.5 && o.b < nearest) { nearest = o.b; owner = p - d; }
              }
            }
          }
          // Within the inner rings the line is whole; on the outer ring, the share of taps across an edge softens its
          // last pixel (a straight edge at the ring's distance crosses one tap in eight).
          float edge = max(inner, clamp(0.5 * outer, 0.0, 1.0));
          if (edge <= 0.004 || nearest > 1e29) discard;
          vec4 tone = texelFetch(tones, clamp(owner, ivec2(0), ivec2(window.zw) - 1), 0);
          vec3 rgb = ownColour > 0.5 ? fogged(lineColour, nearest) : tone.rgb;
          float alpha = edge * lineOpacity * tone.a;
          if (alpha <= 0.004) discard;
          float z = -nearest;
          float clipZ = projectionMatrix[2][2] * z + projectionMatrix[3][2];
          float clipW = projectionMatrix[2][3] * z + projectionMatrix[3][3];
          gl_FragDepth = clamp(0.5 * clipZ / clipW + 0.5, 0.0, 1.0);
          fragment = vec4(rgb, alpha);
        }
      `,
    });
    this.material.userData.regionEdge = true;
    this.material.userData.releaseRegionTarget = () => this.release();
    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = OUTLINE_ORDER;
    this.mesh.visible = false;
    // Past the regions' fill: a later draw reads the buffer only if it made it.
    this.mesh.onBeforeRender = () => {
      this.slots.regionSkip.value = 0;
    };
    const empty = new BufferGeometry();
    empty.setAttribute("position", new BufferAttribute(new Float32Array(9), 3));
    this.hook = new Mesh(empty, new MeshBasicMaterial({ transparent: true, colorWrite: false, depthWrite: false, depthTest: false }));
    this.hook.frustumCulled = false;
    this.hook.renderOrder = SURFACE_ORDER;
    this.hook.visible = false;
    this.hook.onBeforeRender = (renderer, scene, camera) => this.prepare(renderer as WebGLRenderer, scene as Scene, camera);
  }

  /**
   * Outline these surface meshes (every set of regions on screen) in `style`, null for none; `step` is the march step
   * of the regions arriving, Å, which sets how deep a fold must be; `source` one of their materials.
   */
  set(style: RegionOutline | null, surfaces: Mesh[], matrix: number[][] | null, step: number, source: ShaderMaterial | null): void {
    this.style = style && surfaces.length ? style : null;
    this.surfaces = surfaces;
    this.source = source;
    this.mesh.visible = this.hook.visible = this.style !== null && this.usable !== false;
    if (!this.mesh.visible) this.slots.regionSkip.value = 0;
    // No outline holds no buffer: the targets are made again, at the size drawn, when one is next asked for.
    if (!this.style) this.release();
    const corners: Vector3[] = [];
    if (matrix && this.style) {
      for (const surface of surfaces) {
        for (let bits = 0; bits < 8; bits += 1) {
          const u=(surface.material as ShaderMaterial).uniforms;
          const low=(u?.regionLow?.value as Vector3 | undefined)?.toArray() ?? [0,0,0];
          const high=(u?.regionHigh?.value as Vector3 | undefined)?.toArray() ?? [1,1,1];
          const f = [0, 1, 2].map(axis => (bits>>axis)&1 ? high[axis]:low[axis]);
          corners.push(new Vector3(...[0, 1, 2].map((axis) =>
            f[0] * matrix[0][axis] + f[1] * matrix[1][axis] + f[2] * matrix[2][axis] + surface.position.getComponent(axis))));
        }
      }
    }
    this.corners = corners;
    if (!this.style) return;
    const uniforms = this.material.uniforms;
    uniforms.cutEdges.value=source?.uniforms.regionInvert.value ?? 0;
    uniforms.folds.value = this.style.edges ? 1 : 0;
    uniforms.foldDepth.value = FOLD_STEPS * step;
    const rgb = this.style.color ? channels(this.style.color) : null;
    uniforms.ownColour.value = rgb ? 1 : 0;
    if (rgb) (uniforms.lineColour.value as Vector3).set(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255);
    uniforms.lineOpacity.value = this.style.opacity;
  }

  /**
   * A surface buffer at least `width` by `height`: a half-float attachment, a byte one and a 16-bit depth buffer, 14
   * bytes a pixel. Kept while the box fits it and fills at least half of it, so it grows in steps and shrinks only when
   * the box has.
   */
  private targetFor(width: number, height: number): WebGLRenderTarget {
    const wide = Math.ceil(width / TARGET_STEP) * TARGET_STEP;
    const tall = Math.ceil(height / TARGET_STEP) * TARGET_STEP;
    const kept = this.target;
    if (kept && kept.width >= width && kept.height >= height && kept.width * kept.height <= 2 * wide * tall) return kept;
    kept?.depthTexture?.dispose();
    kept?.dispose();
    const target = new WebGLRenderTarget(wide, tall, { count: 2, type: HalfFloatType, depthBuffer: true, stencilBuffer: false,
      minFilter: NearestFilter, magFilter: NearestFilter, depthTexture: new DepthTexture(wide, tall, UnsignedShortType) });
    // The line's colour and fade need no more than a byte each.
    target.textures[1].type = UnsignedByteType;
    this.target = target;
    return target;
  }

  /** The cells' box on screen, as normalised device coordinates; the whole screen when a corner is behind the eye. */
  private screenSpan(camera: Camera): [number, number, number, number] {
    let [left, bottom, right, top] = [Infinity, Infinity, -Infinity, -Infinity];
    if (!this.corners.length) return [-1, -1, 1, 1];
    const parent = this.surfaces[0]?.parent;
    for (const at of this.corners) {
      const corner = this.corner.copy(at);
      if (parent) corner.applyMatrix4(parent.matrixWorld);
      corner.applyMatrix4(camera.matrixWorldInverse);
      if (corner.z >= 0) return [-1, -1, 1, 1];
      corner.applyMatrix4(camera.projectionMatrix);
      left = Math.min(left, corner.x);
      right = Math.max(right, corner.x);
      bottom = Math.min(bottom, corner.y);
      top = Math.max(top, corner.y);
    }
    return [Math.max(-1, left), Math.max(-1, bottom), Math.min(1, right), Math.min(1, top)];
  }

  private prepare(renderer: WebGLRenderer, scene: Scene, camera: Camera): void {
    this.slots.regionSkip.value = 0;
    const style = this.style;
    if (!style) return;
    if (this.usable === null) {
      this.usable = Boolean(renderer.capabilities.isWebGL2 && renderer.extensions.has("EXT_color_buffer_float"));
      if (!this.usable) {
        this.mesh.visible = this.hook.visible = false;
        return;
      }
    }
    const previous = renderer.getRenderTarget();
    const drawn = previous
      ? renderer.getCurrentViewport(this.viewport)
      : renderer.getViewport(this.viewport).multiplyScalar(renderer.getPixelRatio()).floor();
    const [x, y, width, height] = depthWindow(drawn);
    // Device pixels a CSS pixel spans in the window this is drawn in: its height against the view's own (a tiled
    // still's window is the whole picture, so a saved line is as wide as the screen's, at the picture's density).
    const cssHeight = (camera.userData.cssHeight as number | undefined) ?? 0;
    const density = cssHeight > 0 ? height / cssHeight : renderer.getPixelRatio();
    const radius = Math.max(0.5, (style.width * density) / 2);
    const margin = Math.ceil(radius) + 2;
    const [left, bottom, right, top] = this.screenSpan(camera);
    const across = (ndc: number, size: number) => Math.min(size, Math.max(0, Math.round(((ndc + 1) / 2) * size)));
    const x0 = Math.max(0, across(left, width) - margin);
    const y0 = Math.max(0, across(bottom, height) - margin);
    const x1 = Math.min(width, across(right, width) + margin);
    const y1 = Math.min(height, across(top, height) + margin);
    if (x1 <= x0 || y1 <= y0) {
      (this.material.uniforms.box.value as Vector4).set(0, 0, 0, 0);
      return;
    }
    (this.material.uniforms.box.value as Vector4).set((2 * x0) / width - 1, (2 * y0) / height - 1, (2 * x1) / width - 1, (2 * y1) / height - 1);

    // The buffer covers the box alone: drawn with the window's own projection, shifted so the box's corner is its own.
    const target = this.targetFor(x1 - x0, y1 - y0);
    target.viewport.set(-x0, -y0, width, height);
    target.scissor.set(0, 0, x1 - x0, y1 - y0);
    target.scissorTest = true;
    const uniforms = this.material.uniforms;
    (uniforms.window.value as Vector4).set(x + x0, y + y0, x1 - x0, y1 - y0);
    this.slots.regionWindow.value.set(x + x0, y + y0, x1 - x0, y1 - y0);
    uniforms.surfaces.value = target.textures[0];
    uniforms.tones.value = target.textures[1];
    uniforms.radius.value = radius;
    const source = this.source?.uniforms;
    if (source) {
      const mix = source.regionMix.value as number;
      uniforms.across.value = mix * mix * (3 - 2 * mix);
      (uniforms.fogColor.value as Vector3).copy(source.fogColor.value as Vector3);
      uniforms.fogLevel.value = source.fogLevel.value;
      uniforms.fogNear.value = source.fogNear.value;
      uniforms.fogFar.value = source.fogFar.value;
    }

    const clears = renderer.autoClear;
    const seen = camera.layers.mask;
    const clearColor = renderer.getClearColor(this.clearColor);
    const clearAlpha = renderer.getClearAlpha();
    try {
      renderer.setRenderTarget(target);
      renderer.setClearColor(0x000000, 0);
      renderer.clear(true, true, false);
      renderer.autoClear = false;
      camera.layers.set(REGION_SURFACE_LAYER);
      renderer.render(scene, camera);
      this.slots.regionSurfaces.value = target.textures[0];
    } finally {
      camera.layers.mask = seen;
      renderer.autoClear = clears;
      renderer.setClearColor(clearColor, clearAlpha);
      renderer.setRenderTarget(previous);
    }
  }

  private release(): void {
    this.target?.depthTexture?.dispose();
    this.target?.dispose();
    this.target = null;
    this.slots.regionSurfaces.value = null;
    this.slots.regionSkip.value = 0;
  }

  dispose(): void {
    this.release();
    this.hook.geometry.dispose();
    (this.hook.material as MeshBasicMaterial).dispose();
    this.geometry.dispose();
    this.material.dispose();
  }
}
