import { GLSL3, Mesh, NearestFilter, NoBlending, OrthographicCamera, PlaneGeometry, Scene, ShaderMaterial, SRGBColorSpace, Vector4, WebGLRenderTarget, type Texture, type WebGLRenderer } from "three";

/**
 * A target of `samples` a pixel drawn into as if it were the screen: three encodes its own materials' output (the
 * badges) for the target's colour space only on a target it takes for a display's. The storage is named outright,
 * because the multisampled buffer would otherwise be sRGB and the texture it resolves into linear, and a blit between
 * the two is refused. So it carries exactly the bytes a direct draw would have left.
 */
export function displayTarget(width: number, height: number, samples: number): WebGLRenderTarget {
  const target = new WebGLRenderTarget(width, height, { samples, stencilBuffer: true, depthBuffer: true });
  target.texture.colorSpace = SRGBColorSpace;
  target.texture.internalFormat = "RGBA8";
  target.texture.minFilter = target.texture.magFilter = NearestFilter;
  (target as WebGLRenderTarget & { isXRRenderTarget: boolean }).isXRRenderTarget = true;
  return target;
}

/** A display target's picture laid over a canvas, texel for pixel. */
export interface TargetCopy {
  readonly scene: Scene;
  readonly camera: OrthographicCamera;
  /** Read `texture` in the draws of `scene` that follow. */
  of(texture: Texture): void;
  dispose(): void;
}

export function targetCopy(): TargetCopy {
  const material = new ShaderMaterial({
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
  const scene = new Scene();
  const quad = new Mesh(new PlaneGeometry(1, 1), material);
  quad.frustumCulled = false;
  scene.add(quad);
  return {
    scene,
    camera: new OrthographicCamera(),
    of(texture) {
      material.uniforms.source.value = texture;
    },
    dispose() {
      material.dispose();
      quad.geometry.dispose();
    },
  };
}

/** Draws at four samples a pixel onto a canvas made with one. */
export interface Multisampled {
  render(draw: () => void): void;
  /** The target given back; the next draw makes it again. */
  release(): void;
  dispose(): void;
}

export function multisampledOnto(webgl: WebGLRenderer): Multisampled {
  const copy = targetCopy(), viewport = new Vector4(), whole = new Vector4();
  let target: WebGLRenderTarget | null = null;
  const release = (): void => {
    target?.dispose();
    target = null;
  };
  return {
    render(draw) {
      const { width, height } = webgl.domElement, ratio = webgl.getPixelRatio();
      if (target?.width !== width || target.height !== height) {
        release();
        target = displayTarget(width, height, 4);
      }
      // A tile's viewport is the whole picture's, moved under the buffer (`gl/tiles.ts`).
      webgl.getViewport(viewport);
      target.viewport.copy(viewport).multiplyScalar(ratio).floor();
      webgl.setRenderTarget(target);
      try {
        draw();
      } finally {
        webgl.setRenderTarget(null);
      }
      copy.of(target.texture);
      webgl.setViewport(whole.set(0, 0, width / ratio, height / ratio));
      webgl.render(copy.scene, copy.camera);
      webgl.setViewport(viewport);
    },
    release,
    dispose() {
      release();
      copy.dispose();
    },
  };
}
