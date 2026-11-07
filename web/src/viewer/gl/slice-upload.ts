import { RedFormat, RGFormat, type DataTexture, type WebGLRenderer } from "three";
import { checksDecode, largestError, probe, recordDecoded, recordUpload } from "../../lib/probe";
import { decodeFloats, orderOf, packedSite, PACKED_VALUES } from "./packed-positions";
import { gpuTimer } from "./gpu-timer";
import { timed } from "../../lib/present-profile";
import type { Packed } from "./packed-textures";

/**
 * Send rows of a position texture to the card alone (`gl/positions.ts` `RowSender`): one `texSubImage2D` of
 * `count` rows from `first`, read from the texture's buffer at that row.
 *
 * three uploads a texture whole whenever its version moves, so the slices go round it: the texture's storage is
 * allocated through three, with its data marked not ready, and three is left believing it uploaded what it holds.
 * The binding and the unpack state go through three's own state, so its cache of both stays true.
 *
 * A packed frame (`userData.packed`, `gl/packed-positions.ts`) sends its eight bytes a site instead, into an
 * integer texture of its own, and once the last row is there a pass on the card decodes it into the texture's
 * float storage: the shaders read floats as ever. That pass is raw WebGL, and three's state is reset after it.
 * Where the card cannot draw into a float texture, nothing is sent and the floats go whole when it is drawn.
 */
export function sliceSender(renderer: () => WebGLRenderer | null, floatsOnly = false): (texture: DataTexture, first: number, count: number) => boolean {
  const send = slicer(renderer, floatsOnly);
  return (texture, first, count) => timed("upload", () => send(texture, first, count));
}

function slicer(renderer: () => WebGLRenderer | null, floatsOnly: boolean): (texture: DataTexture, first: number, count: number) => boolean {
  const decoders = new WeakMap<WebGLRenderer, Decoder | null>();
  return (texture, first, count) => {
    const webgl = renderer();
    if (!webgl) return false;
    const gl = webgl.getContext() as WebGL2RenderingContext;
    const packed = floatsOnly ? undefined : texture.userData.packed as Packed | undefined;
    let decoder: Decoder | null = null;
    if (packed) {
      if (!decoders.has(webgl)) decoders.set(webgl, decoderFor(gl));
      decoder = decoders.get(webgl) ?? null;
      if (!decoder) return false;
    }
    const held = webgl.properties.get(texture) as { __webglTexture?: WebGLTexture; __version?: number };
    // Timed from here: a call that makes the texture's storage (three's `initTexture`) says so.
    const began = probe ? performance.now() : 0;
    const storage = !held.__webglTexture || held.__version !== texture.version;
    if (storage) {
      texture.needsUpdate = true;
      texture.source.dataReady = false;
      try {
        webgl.initTexture(texture);
      } finally {
        texture.source.dataReady = true;
      }
    }
    if (!held.__webglTexture) return false;
    const { data, width, height } = texture.image as { data: Float32Array; width: number; height: number };
    const label = (what: string, made: boolean) => [what, made ? "its texture made" : "", storage ? "the float storage made" : ""].filter(Boolean).join(", ");
    if (packed && decoder) {
      try {
        const made = decoder.send(packed, width, height, first, count);
        if (probe) recordUpload(performance.now() - began, width * count * PACKED_VALUES * 2, label("packed", made));
        if (first + count < height || decoder.decode(packed, held.__webglTexture, width, height, data)) return true;
        // A linked shader and an advertised extension do not prove the destination was written.
        // The existing whole-float upload path must own this frame when decoding fails.
        decoders.set(webgl, null);
        decoder.dispose();
        return false;
      } finally { webgl.resetState(); }
    }
    webgl.state.bindTexture(gl.TEXTURE_2D, held.__webglTexture);
    webgl.state.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    webgl.state.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    webgl.state.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    const channels = texture.format === RedFormat ? 1 : texture.format === RGFormat ? 2 : 4;
    const format = channels === 1 ? gl.RED : channels === 2 ? gl.RG : gl.RGBA;
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, first, width, count, format, gl.FLOAT, data, first * width * channels);
    if (probe) recordUpload(performance.now() - began, width * count * 16, label("floats", false));
    webgl.state.unbindTexture();
    return true;
  };
}

interface Decoder {
  /** Rows `first` to `first + count` of a packed frame into its integer texture; true if that texture was made for it. */
  send(packed: Packed, width: number, height: number, first: number, count: number): boolean;
  /** The packed frame, all of it sent, decoded into `target`'s float storage. */
  decode(packed: Packed, target: WebGLTexture, width: number, height: number, floats: Float32Array): boolean;
  dispose(): void;
}

const VERTEX = `#version 300 es
void main() {
  vec2 corner = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`;

/**
 * A site's xyz from its tile's origin and span, as `packed-positions.ts` `unpackSite` does: its three integers are at
 * its place in the groups' order (`order`), three a place, in a one-channel texture of the float texture's width.
 */
const FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
uniform highp usampler2D packed;
uniform highp isampler2D tileOf;
uniform highp isampler2D order;
uniform highp sampler2D tiles;
out vec4 position;
uint value(int at) {
  int across = textureSize(packed, 0).x;
  return texelFetch(packed, ivec2(at % across, at / across), 0).r;
}
void main() {
  ivec2 texel = ivec2(gl_FragCoord.xy);
  int from = texelFetch(order, texel, 0).r * 3;
  uvec3 q = uvec3(value(from), value(from + 1), value(from + 2));
  int tile = texelFetch(tileOf, texel, 0).r;
  int across = textureSize(tiles, 0).x;
  int origin = tile * 2;
  vec3 low = texelFetch(tiles, ivec2(origin % across, origin / across), 0).xyz;
  vec3 span = texelFetch(tiles, ivec2((origin + 1) % across, (origin + 1) / across), 0).xyz;
  position = vec4(low + vec3(q) * (span / 65535.0), 1.0);
}`;

/** The widest a tile texture's row gets. */
const TILE_ROW = 2048;

function decoderFor(gl: WebGL2RenderingContext): Decoder | null {
  if (!gl.getExtension("EXT_color_buffer_float")) return null;
  const shader = (kind: number, source: string) => {
    const made = gl.createShader(kind)!;
    gl.shaderSource(made, source);
    gl.compileShader(made);
    return made;
  };
  const program = gl.createProgram()!;
  const vertex = shader(gl.VERTEX_SHADER, VERTEX);
  const fragment = shader(gl.FRAGMENT_SHADER, FRAGMENT);
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.warn("cavitas: packed frames are sent as floats, since their decoder did not build", gl.getProgramInfoLog(program));
    gl.deleteProgram(program);
    return null;
  }
  const at = (name: string) => gl.getUniformLocation(program, name);
  const timer = probe ? gpuTimer(gl) : null;
  const framebuffer = gl.createFramebuffer()!;
  let verified = false;
  /** Per staging (`Packed.key`): its integer texture; per run, its sites' tiles and order; per staging, its tiles' texture. */
  const integers = new Map<Packed["key"], { texture: WebGLTexture; width: number; height: number }>();
  const tileTextures = new WeakMap<Int32Array, WebGLTexture>();
  const orderTextures = new WeakMap<Int32Array, WebGLTexture>();
  /** A run's per-site integers as a one-channel texture of the float texture's shape, made once. */
  const siteTexture = (held: WeakMap<Int32Array, WebGLTexture>, values: Int32Array, width: number, height: number) => {
    let texture = held.get(values);
    if (texture) return texture;
    texture = texture2D(gl.R32I, width, height);
    const padded = new Int32Array(width * height);
    padded.set(values.subarray(0, padded.length));
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RED_INTEGER, gl.INT, padded);
    held.set(values, texture);
    return texture;
  };
  const metas = new Map<Packed["key"], { texture: WebGLTexture; width: number; height: number }>();
  const allocated = new Set<WebGLTexture>();
  /** The packed textures of stagings whose positions were disposed, given back. */
  const sweep = () => {
    for (const held of [integers, metas]) {
      for (const [key, entry] of held) {
        if (!key.disposed) continue;
        gl.deleteTexture(entry.texture);
        held.delete(key);
      }
    }
  };
  const texture2D = (internal: number, width: number, height: number) => {
    const made = gl.createTexture()!;
    allocated.add(made);
    gl.bindTexture(gl.TEXTURE_2D, made);
    gl.texStorage2D(gl.TEXTURE_2D, 1, internal, width, height);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    return made;
  };
  const unpacking = () => {
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
    gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
  };
  return {
    dispose() {
      for (const texture of allocated) gl.deleteTexture(texture);
      allocated.clear();
      gl.deleteFramebuffer(framebuffer);
      gl.deleteProgram(program);
    },
    send(packed, width, height, first, count) {
      if (first === 0) sweep();
      let integer = integers.get(packed.key);
      const made = !integer || integer.width !== width || integer.height !== height * PACKED_VALUES;
      if (made) {
        if (integer) gl.deleteTexture(integer.texture);
        integer = { texture: texture2D(gl.R16UI, width, height * PACKED_VALUES), width, height: height * PACKED_VALUES };
        integers.set(packed.key, integer);
      }
      unpacking();
      gl.bindTexture(gl.TEXTURE_2D, integer!.texture);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, first * PACKED_VALUES, width, count * PACKED_VALUES, gl.RED_INTEGER, gl.UNSIGNED_SHORT,
        packed.texels, first * width * PACKED_VALUES);
      return made;
    },
    decode(packed, target, width, height, floats) {
      unpacking();
      const sites = siteTexture(tileTextures, packed.layout.tileOf, width, height);
      const order = siteTexture(orderTextures, orderOf(packed.layout.groupSites, packed.layout.tileOf.length), width, height);
      const halves = packed.tiles.length / 4;
      const across = Math.min(TILE_ROW, Math.max(2, halves));
      const down = Math.max(1, Math.ceil(halves / across));
      let meta = metas.get(packed.key);
      if (!meta || meta.width !== across || meta.height !== down) {
        if (meta) gl.deleteTexture(meta.texture);
        meta = { texture: texture2D(gl.RGBA32F, across, down), width: across, height: down };
        metas.set(packed.key, meta);
      }
      const rows = new Float32Array(across * down * 4);
      rows.set(packed.tiles);
      gl.bindTexture(gl.TEXTURE_2D, meta.texture);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, across, down, gl.RGBA, gl.FLOAT, rows);

      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0);
        return false;
      }
      gl.viewport(0, 0, width, height);
      for (const cap of [gl.BLEND, gl.DEPTH_TEST, gl.STENCIL_TEST, gl.SCISSOR_TEST, gl.CULL_FACE, gl.RASTERIZER_DISCARD]) gl.disable(cap);
      gl.colorMask(true, true, true, true);
      gl.useProgram(program);
      gl.bindVertexArray(null);
      const bind = (unit: number, texture: WebGLTexture, name: string) => {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.uniform1i(at(name), unit);
      };
      bind(0, integers.get(packed.key)!.texture, "packed");
      bind(1, sites, "tileOf");
      bind(2, meta.texture, "tiles");
      bind(3, order, "order");
      if (timer) timer.time("decode", () => gl.drawArrays(gl.TRIANGLES, 0, 3));
      else gl.drawArrays(gl.TRIANGLES, 0, 3);
      // Verify the actual driver once, without decoding or reading a million-site frame on the CPU.
      // A failed float render/readback otherwise becomes live geometry (long bonds and a stretched scene).
      let correct = gl.getError() === gl.NO_ERROR;
      if (correct && !verified) {
        const expected = new Float64Array(3);
        const sample = new Float32Array(4);
        const sites = packed.layout.tileOf.length;
        for (let at = 0; at < Math.min(12, sites); at += 1) {
          const site = Math.floor(at * (sites - 1) / Math.max(1, Math.min(12, sites) - 1));
          gl.readPixels(site % width, Math.floor(site / width), 1, 1, gl.RGBA, gl.FLOAT, sample);
          packedSite(packed.texels, packed.tiles, packed.layout, site, expected);
          for (let axis = 0; axis < 3; axis += 1) {
            if (!(Math.abs(sample[axis] - expected[axis]) <= Math.max(1, Math.abs(expected[axis])) * 2 ** -20)) correct = false;
          }
          if (sample[3] !== 1) correct = false;
        }
        correct &&= gl.getError() === gl.NO_ERROR;
        verified = correct;
      }
      if (checksDecode) {
        const back = new Float32Array(width * height * 4);
        gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, back);
        decodeFloats(floats, packed, packed.layout);
        recordDecoded(largestError(back, floats, packed.layout.tileOf.length), packed.half);
      }
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return correct;
    },
  };
}
