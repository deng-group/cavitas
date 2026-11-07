import {
  FramebufferTexture, GLSL3, LinearFilter, Mesh, NoBlending, OrthographicCamera, PlaneGeometry, Scene,
  ShaderMaterial, Vector2, Vector4, WebGLRenderTarget, type WebGLRenderer,
} from 'three';

const PAIRS = 16;
/** Bilinear pairs of adjacent Gaussian taps, in the small texture's actual texels. */
function kernel(sigma: number) {
  const weights = new Float32Array(PAIRS + 1), offsets = new Float32Array(PAIRS + 1);
  weights[0] = 1;
  const count = Math.min(PAIRS, Math.ceil(3 * sigma / 2));
  let total = 1;
  for (let i = 1; i <= count; i++) {
    const a = 2 * i - 1, b = 2 * i;
    const wa = Math.exp(-0.5 * (a / sigma) ** 2), wb = Math.exp(-0.5 * (b / sigma) ** 2);
    weights[i] = wa + wb; offsets[i] = (a * wa + b * wb) / (wa + wb); total += 2 * weights[i];
  }
  for (let i = 0; i <= count; i++) weights[i] /= total;
  return { weights, offsets, count };
}

/** Frost the Workspace band in its scene submission; CSS keeps the matte tint.
 * The area prefilter prevents a periodic crystal aliasing into a grid when reduced.
 * Captures and body-only refinement never enter this path. Pixel buffers go back after the hand rests.
 */
export function bandGlassFor(renderer: WebGLRenderer) {
  const material = new ShaderMaterial({
    glslVersion: GLSL3, blending: NoBlending, depthTest: false, depthWrite: false,
    uniforms: {
      source: { value: null }, direction: { value: new Vector2() }, pixel: { value: new Vector2() },
      offset: { value: new Vector2() }, extent: { value: new Vector2(1, 1) }, saturation: { value: 1 },
      reduce: { value: 0 }, weights: { value: new Float32Array(PAIRS + 1) },
      offsets: { value: new Float32Array(PAIRS + 1) }, count: { value: 0 },
    },
    vertexShader: `out vec2 vUv;
      void main() { vUv = uv; gl_Position = vec4(position.xy * 2.0, 0.0, 1.0); }`,
    fragmentShader: `uniform sampler2D source;
      uniform vec2 direction, pixel, offset, extent;
      uniform float saturation, weights[${PAIRS + 1}], offsets[${PAIRS + 1}];
      uniform int reduce, count;
      in vec2 vUv;
      out vec4 fragment;
      void main() {
        vec2 uv = offset + vUv * extent;
        vec4 color;
        if (reduce != 0) {
          // Four bilinear samples cover a 4x4 source footprint before either axis is reduced.
          color = (texture(source, uv + pixel) + texture(source, uv - pixel)
            + texture(source, uv + vec2(pixel.x, -pixel.y))
            + texture(source, uv + vec2(-pixel.x, pixel.y))) * 0.25;
        } else {
          color = texture(source, uv) * weights[0];
          for (int i = 1; i <= ${PAIRS}; ++i) {
            if (i > count) break;
            vec2 step = direction * offsets[i];
            color += (texture(source, uv + step) + texture(source, uv - step)) * weights[i];
          }
        }
        float grey = dot(color.rgb, vec3(0.213, 0.715, 0.072));
        fragment = vec4(mix(vec3(grey), color.rgb, saturation), color.a);
      }`,
  });
  const geometry = new PlaneGeometry(1, 1), quad = new Mesh(geometry, material), scene = new Scene();
  quad.frustumCulled = false; scene.add(quad);
  const camera = new OrthographicCamera();
  const viewport = new Vector4(), savedViewport = new Vector4(), savedScissor = new Vector4(), position = new Vector2();
  type Buffer = { source: FramebufferTexture; small: WebGLRenderTarget; horizontal: WebGLRenderTarget;
    x: ReturnType<typeof kernel>; y: ReturnType<typeof kernel> };
  const buffers = new Map<string, Buffer>();
  function release() {
    for (const { source, small, horizontal } of buffers.values()) { source.dispose(); small.dispose(); horizontal.dispose(); }
    buffers.clear();
  }
  let idle = 0, lastDraw = 0;
  const rest = () => {
    const remaining = 250 - (performance.now() - lastDraw);
    if (remaining > 0) { idle = window.setTimeout(rest, remaining); return; }
    idle = 0; release();
  };
  return {
    draw(above: number) {
      lastDraw = performance.now(); if (!idle) idle = window.setTimeout(rest, 250);
      renderer.getCurrentViewport(viewport);
      const ratio = renderer.getPixelRatio(), sigma = 16 * ratio;
      const band = Math.min(viewport.w, Math.round(above * ratio));
      if (band < 1 || viewport.z < 1) return;
      const padding = Math.min(viewport.w - band, Math.ceil(3 * sigma));
      const width = viewport.z, height = band + padding, key = `${width}:${height}`;
      let buffer = buffers.get(key);
      if (!buffer) {
        const source = new FramebufferTexture(width, height);
        source.minFilter = source.magFilter = LinearFilter;
        const w = Math.max(1, Math.ceil(width / 4)), h = Math.max(1, Math.ceil(height / 4));
        const target = () => new WebGLRenderTarget(w, h, { minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false, stencilBuffer: false });
        buffers.set(key, buffer = { source, small: target(), horizontal: target(), x: kernel(sigma / 4), y: kernel(sigma / 4) });
      }
      const { source, small, horizontal } = buffer;
      renderer.getViewport(savedViewport); renderer.getScissor(savedScissor);
      const scissorTest = renderer.getScissorTest(), u = material.uniforms;
      const useKernel = (one: ReturnType<typeof kernel>, x: number, y: number) => {
        u.weights.value = one.weights; u.offsets.value = one.offsets; u.count.value = one.count;
        u.direction.value.set(x, y); material.uniformsNeedUpdate = true;
      };
      try {
        renderer.copyFramebufferToTexture(source, position.set(viewport.x, viewport.y + viewport.w - height));
        u.source.value = source; u.reduce.value = 1; u.pixel.value.set(1 / width, 1 / height);
        u.offset.value.set(0, 0);
        // Keep 4x4 footprints aligned to source texels even when the pane width is not divisible by four.
        u.extent.value.set(4 * small.width / width, 4 * small.height / height); u.saturation.value = 1;
        material.uniformsNeedUpdate = true;
        renderer.setRenderTarget(small); renderer.render(scene, camera);
        u.source.value = small.texture; u.reduce.value = 0; u.extent.value.set(1, 1);
        useKernel(buffer.x, 1 / small.width, 0);
        renderer.setRenderTarget(horizontal); renderer.render(scene, camera);
        u.source.value = horizontal.texture; u.offset.value.set(0, padding / (4 * horizontal.height));
        u.extent.value.set(width / (4 * horizontal.width), band / (4 * horizontal.height)); u.saturation.value = 1.6;
        useKernel(buffer.y, 0, 1 / horizontal.height);
        renderer.setRenderTarget(null);
        renderer.setViewport(viewport.x / ratio, (viewport.y + viewport.w - band) / ratio, width / ratio, band / ratio);
        renderer.setScissor(viewport.x / ratio, (viewport.y + viewport.w - band) / ratio, width / ratio, band / ratio);
        renderer.setScissorTest(true); renderer.render(scene, camera);
      } finally {
        renderer.setRenderTarget(null); renderer.setViewport(savedViewport);
        renderer.setScissor(savedScissor); renderer.setScissorTest(scissorTest);
      }
    },
    dispose() { window.clearTimeout(idle); release(); material.dispose(); geometry.dispose(); },
  };
}
