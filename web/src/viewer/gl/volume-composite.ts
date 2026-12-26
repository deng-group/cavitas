import { BufferAttribute, BufferGeometry, Color, DepthTexture, GLSL3, HalfFloatType, Mesh, NearestFilter, NormalBlending, UnsignedIntType, Vector3, Vector4, WebGLRenderTarget, type Camera, type Material, type Object3D, type Scene, type ShaderMaterial, type WebGLRenderer } from "three";
import { ShaderMaterial as MaterialShader } from "three";
import { depthWindow } from "./edge-depth";
import { VOLUME_LAYER } from "./volume-layer";

/** How the last WebGL volume layer blended, or why it used mesh order. */
export let volumeBlend = "none";

const writesOpaqueDepth = (material: Material): boolean =>
  material.visible && !material.transparent && material.colorWrite && material.depthWrite && material.depthTest;

/** The full-screen composite and the passes it runs before itself. */
export function compositeMesh(primitives: Mesh[], corners: readonly Vector3[]): { mesh: Mesh; dispose(): void } {
  const targets = new Map<string, WebGLRenderTarget>();
  const opaqueTargets = new Map<string, WebGLRenderTarget>();
  const sampledDepth = primitives.some(p => Boolean((p.material as ShaderMaterial).userData.layerField));
  const owned = new Set<Object3D>(primitives);
  const viewport = new Vector4();
  const window = { value: new Vector4(0, 0, 1, 1) };
  const accum = { value: null as unknown };
  const reveal = { value: null as unknown };
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 0, 1, 1, 0, 0, 1, 0]), 3));
  // The rectangle composited, as normalised device coordinates. A uniform: three sends a mesh's vertices to the card
  // before the hook below runs, so corners written there would be drawn a draw late.
  const box = { value: new Vector4() };
  const corner = new Vector3();
  const material = new MaterialShader({
    glslVersion: GLSL3,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: NormalBlending,
    uniforms: { accum, reveal, window, box },
    vertexShader: /* glsl */ `uniform vec4 box; void main() { gl_Position = vec4(mix(box.xy, box.zw, position.xy), 0.0, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform highp sampler2D accum;
      uniform highp sampler2D reveal;
      uniform vec4 window;
      out vec4 fragment;
      void main() {
        ivec2 texel = clamp(ivec2(gl_FragCoord.xy - window.xy), ivec2(0), ivec2(window.zw) - 1);
        vec4 sum = texelFetch(accum, texel, 0);
        float coverage = 1.0 - exp(-texelFetch(reveal, texel, 0).r);
        if (coverage <= 0.0) discard;
        fragment = vec4(sum.rgb / max(sum.a, 1e-5), coverage);
      }
    `,
  });
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1e9;
  let usable: boolean | null = null;

  const fallBack = (why: string) => {
    volumeBlend = why;
    material.visible = false;
    for (const primitive of primitives) {
      const own = primitive.material as ShaderMaterial;
      own.uniforms.oit.value = 0;
      own.blending = NormalBlending;
      primitive.layers.set(0);
    }
  };

  const targetFor = (width: number, height: number): WebGLRenderTarget => {
    const key = `${width}x${height}`;
    let target = targets.get(key);
    if (!target) {
      for (const old of targets.values()) old.dispose();
      targets.clear();
      target = new WebGLRenderTarget(width, height, { count: 2, type: HalfFloatType, depthBuffer: true, stencilBuffer: false,
        minFilter: NearestFilter, magFilter: NearestFilter });
      targets.set(key, target);
    }
    return target;
  };

  /**
   * The layer's box on screen, as normalised device coordinates `[left, bottom, right, top]`: the passes and the
   * composite touch those pixels alone, which is most of what a density that fills part of the picture saves. The
   * whole screen where a corner stands behind the camera.
   */
  const screenSpan = (camera: Camera): [number, number, number, number] => {
    let [left, bottom, right, top] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const at of corners) {
      corner.copy(at).applyMatrix4(mesh.matrixWorld).applyMatrix4(camera.matrixWorldInverse);
      if (corner.z >= 0) return [-1, -1, 1, 1];
      corner.applyMatrix4(camera.projectionMatrix);
      left = Math.min(left, corner.x);
      right = Math.max(right, corner.x);
      bottom = Math.min(bottom, corner.y);
      top = Math.max(top, corner.y);
    }
    return [Math.max(-1, left), Math.max(-1, bottom), Math.min(1, right), Math.min(1, top)];
  };

  mesh.onBeforeRender = (renderer: WebGLRenderer, scene: Scene, camera: Camera) => {
    if (usable === null) {
      usable = Boolean(renderer.capabilities.isWebGL2 && renderer.extensions.has("EXT_color_buffer_float"));
      if (!usable) {
        fallBack("mesh order: no float colour targets (EXT_color_buffer_float)");
        return;
      }
      volumeBlend = "weighted";
    }
    if (!usable) return;
    const previous = renderer.getRenderTarget();
    const drawn = previous
      ? renderer.getCurrentViewport(viewport)
      : renderer.getViewport(viewport).multiplyScalar(renderer.getPixelRatio()).floor();
    const [x, y, width, height] = depthWindow(drawn);
    const target = targetFor(width, height);
    let opaque = target;
    if (sampledDepth) {
      const key = `${width}x${height}`;
      let found = opaqueTargets.get(key);
      if (!found) {
        for (const old of opaqueTargets.values()) old.dispose(); opaqueTargets.clear();
        found = new WebGLRenderTarget(width, height, { depthBuffer: true, stencilBuffer: false });
        found.depthTexture = new DepthTexture(width, height, UnsignedIntType);
        opaqueTargets.set(key, found);
      }
      opaque = found;
      for (const primitive of primitives) {
        const u = (primitive.material as ShaderMaterial).uniforms;
        if (u.opaqueDepth) { u.opaqueDepth.value = opaque.depthTexture; u.hasOpaqueDepth.value = 1; }
      }
    }
    const [left, bottom, right, top] = screenSpan(camera);
    const across = (ndc: number, size: number) => Math.min(size, Math.max(0, Math.round(((ndc + 1) / 2) * size)));
    const x0 = Math.max(0, across(left, width) - 2);
    const y0 = Math.max(0, across(bottom, height) - 2);
    const x1 = Math.min(width, across(right, width) + 2);
    const y1 = Math.min(height, across(top, height) + 2);
    if (x1 <= x0 || y1 <= y0) {
      box.value.set(0, 0, 0, 0);
      return;
    }
    target.scissor.set(x0, y0, x1 - x0, y1 - y0);
    target.scissorTest = true;
    box.value.set((2 * x0) / width - 1, (2 * y0) / height - 1, (2 * x1) / width - 1, (2 * y1) / height - 1);
    window.value.set(x, y, width, height);
    accum.value = target.textures[0];
    reveal.value = target.textures[1];

    const hidden: Object3D[] = [];
    scene.traverseVisible((object) => {
      const own = (object as Mesh).material as Material | Material[] | undefined;
      if (!own || object === mesh) return;
      if (Array.isArray(own) ? !own.every(writesOpaqueDepth) : !writesOpaqueDepth(own)) hidden.push(object);
    });
    const clears = renderer.autoClear;
    const seen = camera.layers.mask;
    const clearColor = renderer.getClearColor(new Color());
    const clearAlpha = renderer.getClearAlpha();
    const colour = renderer.state.buffers.color;
    for (const object of hidden) object.visible = false;
    mesh.visible = false;
    try {
      renderer.setRenderTarget(opaque);
      renderer.setClearColor(0x000000, 0);
      renderer.clear(true, true, false);
      renderer.autoClear = false;
      colour.setMask(false);
      colour.setLocked(true);
      renderer.render(scene, camera);
      colour.setLocked(false);
      colour.setMask(true);
      if (sampledDepth) { renderer.setRenderTarget(target); renderer.clear(true, true, false); }
      for (const object of hidden) object.visible = true;
      for (const object of hidden) if (object.layers.isEnabled(VOLUME_LAYER) && !owned.has(object)) object.visible = false;
      camera.layers.set(VOLUME_LAYER);
      renderer.render(scene, camera);
    } finally {
      colour.setLocked(false);
      for (const object of hidden) object.visible = true;
      mesh.visible = true;
      camera.layers.mask = seen;
      renderer.autoClear = clears;
      renderer.setClearColor(clearColor, clearAlpha);
      renderer.setRenderTarget(previous);
    }
  };

  return {
    mesh,
    dispose() {
      for (const target of targets.values()) target.dispose();
      targets.clear();
      for (const target of opaqueTargets.values()) target.dispose(); opaqueTargets.clear();
      geometry.dispose();
      material.dispose();
    },
  };
}

