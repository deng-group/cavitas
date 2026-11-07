import { htmlBoot } from "../../state/html-boot";
import { DataTexture, FloatType, NearestFilter, RGBAFormat, type Texture, type WebGLRenderer } from "three";
import { gpuTimer } from "./gpu-timer";
import { probe } from "../../lib/probe";
import { floatsOf } from "./packed-textures";

/**
 * The played pose evaluated once a present into one texture: the four position textures weighed as the curve weighs
 * them (`Positions.weights`), written by a pass on the card, so a draw reads one position a site, as a still frame
 * does, rather than four. For a measurement against the four-fetch draw (`window.__CAVITAS_CURVE_PASS__`, read
 * once at boot); WebGL only.
 */
export const CURVE_PASS = htmlBoot("__CAVITAS_CURVE_PASS__") === true;

export interface CurvePass {
  /** The texture the pose is written into, of `shape`. */
  readonly posed: Texture;
  /** Write the pose `weights` give of `textures` into `posed`. False where it cannot (no float target, a lost context). */
  blend(textures: readonly Texture[], weights: ArrayLike<number>): boolean;
  dispose(): void;
}

const VERTEX = `#version 300 es
void main() {
  vec2 corner = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
uniform highp sampler2D before;
uniform highp sampler2D from;
uniform highp sampler2D to;
uniform highp sampler2D after;
uniform vec4 weights;
out vec4 position;
void main() {
  ivec2 texel = ivec2(gl_FragCoord.xy);
  vec4 sum = vec4(0.0);
  if (weights.x != 0.0) sum += weights.x * texelFetch(before, texel, 0);
  if (weights.y != 0.0) sum += weights.y * texelFetch(from, texel, 0);
  if (weights.z != 0.0) sum += weights.z * texelFetch(to, texel, 0);
  if (weights.w != 0.0) sum += weights.w * texelFetch(after, texel, 0);
  position = sum;
}`;

export function curvePassFor(webgl: WebGLRenderer, shape: readonly [number, number]): CurvePass | null {
  const gl = webgl.getContext() as WebGL2RenderingContext;
  if (!gl.getExtension("EXT_color_buffer_float")) return null;
  const [width, height] = shape;
  const posed = new DataTexture(new Float32Array(width * height * 4), width, height, RGBAFormat, FloatType);
  posed.magFilter = NearestFilter;
  posed.minFilter = NearestFilter;
  posed.generateMipmaps = false;
  posed.needsUpdate = true;
  const compile = (kind: number, source: string) => {
    const made = gl.createShader(kind)!;
    gl.shaderSource(made, source);
    gl.compileShader(made);
    return made;
  };
  const program = gl.createProgram()!;
  gl.attachShader(program, compile(gl.VERTEX_SHADER, VERTEX));
  gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FRAGMENT));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  const framebuffer = gl.createFramebuffer()!;
  const timer = probe ? gpuTimer(gl) : null;
  const handle = (texture: Texture): WebGLTexture | undefined => {
    // Uploaded first if it is waiting to be, as a draw would, a packed frame's floats written for it.
    if (texture.userData.whole) {
      floatsOf(texture);
      delete texture.userData.whole;
    }
    webgl.initTexture(texture);
    return (webgl.properties.get(texture) as { __webglTexture?: WebGLTexture }).__webglTexture;
  };
  return {
    posed,
    blend(textures, weights) {
      const target = handle(posed);
      const sources = textures.map(handle);
      if (!target || sources.some((source) => !source)) return false;
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0);
      gl.viewport(0, 0, width, height);
      for (const cap of [gl.BLEND, gl.DEPTH_TEST, gl.STENCIL_TEST, gl.SCISSOR_TEST, gl.CULL_FACE, gl.RASTERIZER_DISCARD]) gl.disable(cap);
      gl.colorMask(true, true, true, true);
      gl.useProgram(program);
      gl.bindVertexArray(null);
      ["before", "from", "to", "after"].forEach((name, unit) => {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, sources[unit]!);
        gl.uniform1i(gl.getUniformLocation(program, name), unit);
      });
      gl.uniform4f(gl.getUniformLocation(program, "weights"), weights[0], weights[1], weights[2], weights[3]);
      if (timer) timer.time("curve", () => gl.drawArrays(gl.TRIANGLES, 0, 3));
      else gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      webgl.resetState();
      return true;
    },
    dispose() {
      posed.dispose();
      gl.deleteProgram(program);
      gl.deleteFramebuffer(framebuffer);
    },
  };
}
