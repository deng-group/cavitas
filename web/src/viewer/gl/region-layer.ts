import {
  BackSide,
  BufferAttribute,
  BufferGeometry,
  Data3DTexture,
  DataTexture,
  GLSL3,
  LinearFilter,
  NoBlending,
  Matrix3,
  Mesh,
  NearestFilter,
  RGBAFormat,
  ShaderMaterial,
  UnsignedByteType,
  Vector2,
  Vector3,
  Vector4,
} from "three";
import type { RegionGridDocument } from "../../types";
import { drawnLabels, fieldOf, fieldReady, fieldShape, prepareField } from "./region-fields";
import { pathWeights } from "../glide";
import { channels } from "../../lib/color";
import { FOG, LIGHT_CHUNK, shared, type SceneUniforms } from "./imposters";
import { followViewport } from "./instances";
import { REGION_SURFACE_LAYER, RegionOutlinePass, type RegionOutline, type SurfaceSlots } from "./region-outline";

export type { RegionOutline };

/**
 * Cavity regions drawn as one field marched along each pixel's ray (`spec/rendering/cavities.md`).
 *
 * A frame's regions arrive as a grid of region numbers (`cavitas/studio/document_regions.py`). Each grid is turned,
 * once, into a field: how far each point is inside some region, smoothed over its neighbours, beside the region
 * number. The pixel shows the first point along its ray where the field crosses one half, coloured as that region,
 * lit by the field's gradient and written at that depth. So:
 *
 * - **only the nearest surface is drawn**, and a region or an atom further back never shows in front of one nearer,
 *   whatever order anything was drawn in;
 * - **a frame between two frames is on the atoms' own curve through four frames' fields**: the inside-ness of the frame
 *   before, the two frames of the step and the frame after are packed into one texture's four channels and weighted as
 *   the atoms are, so a region grows, shrinks, splits and joins as the frames play with no kink at each frame, for one
 *   texture read a march step instead of two; its colour crosses from one frame's to the next's over the step;
 * - **a set of regions arrives and leaves by fading**, over the marker transition, as a sphere marker does; a region
 *   on only one frame of a step keeps its shape and fades in or out over that step.
 *
 * Fields are kept per grid for as long as the grid is (`fieldOf`), so playback and every rebuild read them.
 */

/** One drawn frame's regions: the grid, and per region number (from 1) its colour, or null for one not drawn. */
export interface RegionFrame {
  grid: RegionGridDocument;
  colors: (string | null)[];
  /** Per region number (from 1), its opacity; a hidden region is null in `colors`. */
  opacities?: number[];
  /** Per region number (from 1), the cavity it is, so a region on one frame of a step and not the other fades. */
  labels?: (string | null)[];
}

/** The regions of a scene: one frame's, or every frame's of a followed sequence (null where a frame has none). */
export interface RegionVolume {
  matrix: number[][];
  frames: (RegionFrame | null)[];
  /** Every cell the regions are drawn in: its offset (Cartesian Å) and how strongly they are drawn there (1 in the
   * stored cell, less in a faded neighbouring cell). */
  cells: { offset: number[]; opacity: number }[];
  /** How the regions are outlined on the screen, as a drawing outlines a 3-D shape; null or undefined, not at all. */
  outline?: RegionOutline | null;
  /**
   * The regions turned inside out, in this colour: the cell is drawn solid wherever no drawn region is, so each region
   * is an empty channel through it (the cavities' "channels" mode). Undefined draws the regions themselves.
   */
  inverse?: { color: string; opacity: number };
  /** Two frames mixed straight, without the curve's smoothing through time, so a step lands exactly on the second. */
  direct?: boolean;
}

/** How much darker the outline is than the region's own colour. */
const OUTLINE_SHADE = 0.45;
/** The outer (near) surface is drawn this much darker than the region's colour, the inner (far) surface lighter. */
const OUTER_SHADE = 0.7;
const INNER_LIGHTEN = 0.55;

/** The level the field is cut at: the regions' outline. */
const REST = 0.5;

export { fieldOf };

const EMPTY = new Uint8Array(4);

/** Frames whose fields are made ahead of the playhead, in the direction it plays. */
const FIELDS_AHEAD = 8;
/** Packed curves kept: the step drawn, and the next one made ahead of it. */
const CURVES_KEPT = 3;
const curves = new WeakMap<RegionVolume, Map<string, Uint8Array>>();

/**
 * Four frames' inside-ness (each field's `R`) in one texture's four channels, or null when a frame has no regions or
 * the four grids differ in shape. A volume keeps the last few, so playing forward reads each once.
 */
export function packedCurve(volume: RegionVolume, four: number[]): Uint8Array | null {
  const key = four.join(",");
  const known = curves.get(volume)?.get(key);
  if (known) return known;
  const grids = four.map((frame) => volume.frames[frame]?.grid ?? null);
  if (grids.some((grid) => !grid)) return null;
  const shape = fieldShape(grids[0]!).join(",");
  if (grids.some((grid) => fieldShape(grid!).join(",") !== shape)) return null;
  const fieldsOf = grids.map((grid) => fieldOf(grid!));
  const size = fieldsOf[0].length >> 2;
  // Each point's inside-ness is smoothed through time over a frame and its neighbours, (before + 2 m + after) / 4 with
  // m the median of the three: a steady or steadily changing point keeps its value, while a point inside on one frame
  // only (a region's one-frame blip) or outside on one frame only (a one-frame hole) takes its neighbours' value. A
  // neighbour without regions, or on another grid, stands in for itself.
  const count = volume.frames.length;
  const way = Math.sign(four[2] - four[1]) || Math.sign(four[3] - four[0]) || 1;
  const fieldAt = (frame: number, fallback: Uint8Array): Uint8Array => {
    const grid = frame >= 0 && frame < count ? volume.frames[frame]?.grid : null;
    return grid && fieldShape(grid).join(",") === shape ? fieldOf(grid) : fallback;
  };
  const packed = new Uint8Array(4 * size);
  for (let channel = 0; channel < 4; channel += 1) {
    const field = fieldsOf[channel];
    const before = fieldAt(four[channel] - way, field);
    const after = fieldAt(four[channel] + way, field);
    for (let at = 0; at < size; at += 1) {
      const x = before[4 * at], y = field[4 * at], z = after[4 * at];
      const median = Math.max(Math.min(x, y), Math.min(Math.max(x, y), z));
      packed[4 * at + channel] = (x + 2 * median + z + 2) >> 2;
    }
  }
  // A region on only one frame of the step keeps its shape across all four channels, so it fades (the shader weights
  // its colour by the step) rather than shrinking into nothing.
  const [, from, to] = four;
  if (from === to) return keep(volume, key, packed);
  for (const [own, other] of [[from, to], [to, from]] as const) {
    const lone = loneRegions(volume.frames[own]!, volume.frames[other]!);
    if (!lone.size) continue;
    const labels = drawnLabels(volume.frames[own]!.grid).labels;
    const channel = own === from ? 1 : 2;
    const ownSide = own === from ? [0, 1] : [2, 3];
    for (let at = 0; at < size; at += 1) {
      if (!lone.has(labels[at]) && !lone.has(fieldsOf[channel][4 * at + 1])) continue;
      const value = packed[4 * at + channel];
      for (let at_ = 0; at_ < 4; at_ += 1) {
        const index = 4 * at + at_;
        packed[index] = ownSide.includes(at_) ? value : Math.max(packed[index], value);
      }
    }
  }
  return keep(volume, key, packed);
}

function keep(volume: RegionVolume, key: string, packed: Uint8Array): Uint8Array {
  let kept = curves.get(volume);
  if (!kept) curves.set(volume, (kept = new Map()));
  kept.set(key, packed);
  while (kept.size > CURVES_KEPT) kept.delete(kept.keys().next().value!);
  return packed;
}

/** The region numbers of `own` whose cavity is not drawn on `other`: they fade over a step between the two. */
function loneRegions(own: RegionFrame, other: RegionFrame): Set<number> {
  const lone = new Set<number>();
  if (!own.labels || !other.labels) return lone;
  const there = new Set(other.labels.filter((label, at) => label && other.colors[at]));
  own.labels.forEach((label, at) => {
    if (label && own.colors[at] && !there.has(label)) lone.add(at + 1);
  });
  return lone;
}

/** Make the next step's curve while the page is idle, so reaching it costs one texture upload and nothing else. */
function prepareAhead(volume: RegionVolume, four: number[]): void {
  if (!four.every((frame) => volume.frames[frame])) return;
  const later = (work: () => void) =>
    typeof requestIdleCallback === "function" ? requestIdleCallback(work, { timeout: 200 }) : setTimeout(work, 0);
  later(() => packedCurve(volume, four));
}

function fieldTexture(): Data3DTexture {
  const texture = new Data3DTexture(EMPTY, 1, 1, 1);
  texture.format = RGBAFormat;
  texture.type = UnsignedByteType;
  texture.minFilter = LinearFilter;
  texture.magFilter = LinearFilter;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}

/** The parallelepiped of the cell, as triangles, faces turned in: drawn from inside so a camera in the cell sees it. */
function cellBox(matrix: number[][]): BufferGeometry {
  const corner = (a: number, b: number, c: number) =>
    [0, 1, 2].map((d) => a * matrix[0][d] + b * matrix[1][d] + c * matrix[2][d]);
  const quads = [
    [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]], [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]],
    [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]],
    [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]], [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]],
  ];
  const positions: number[] = [];
  for (const [p, q, r, s] of quads) {
    for (const point of [p, q, r, p, r, s]) positions.push(...corner(point[0], point[1], point[2]));
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(Float32Array.from(positions), 3));
  return geometry;
}

function regionMaterial(values: Partial<SceneUniforms>, matrix: number[][], skip: SurfaceSlots | null): ShaderMaterial {
  const inverse = new Matrix3().set(
    matrix[0][0], matrix[0][1], matrix[0][2],
    matrix[1][0], matrix[1][1], matrix[1][2],
    matrix[2][0], matrix[2][1], matrix[2][2],
  ).invert();
  // `toFrac * cartesian` is the fractional point: the row vector `cartesian · M⁻¹`, written as a column product.
  const toFrac = inverse.clone().transpose();
  const reach = 1.01 * Math.hypot(...[0, 1, 2].map((d) => Math.abs(matrix[0][d]) + Math.abs(matrix[1][d]) + Math.abs(matrix[2][d])));
  const material = new ShaderMaterial({
    glslVersion: GLSL3,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: BackSide,
    uniforms: {
      ...shared(values),
      regionFieldA: { value: fieldTexture() },
      regionFieldB: { value: fieldTexture() },
      regionShapeA: { value: new Vector3(1, 1, 1) },
      regionShapeB: { value: new Vector3(1, 1, 1) },
      regionPalette: { value: null },
      regionMix: { value: 0 },
      regionCurve: { value: fieldTexture() },
      regionWeights: { value: new Vector4(0, 1, 0, 0) },
      regionCurved: { value: 0 },
      regionLevel: { value: REST },
      regionFade: { value: 1 },
      regionStep: { value: 0.3 },
      regionReach: { value: reach },
      regionInvert: { value: 0 },
      regionSolid: { value: new Vector4(0.6, 0.64, 0.68, 0.25) },
      // The outline's surface buffer, read to start each ray at the nearest surface (\`gl/region-outline.ts\`).
      regionSkip: skip?.regionSkip ?? { value: 0 },
      regionSurfaces: skip?.regionSurfaces ?? { value: null },
      regionWindow: skip?.regionWindow ?? { value: new Vector4(0, 0, 1, 1) },
      pixel: { value: new Vector2(2 / 800, 2 / 600) },
      toFrac: { value: toFrac },
    },
    vertexShader: /* glsl */ `
      out vec3 vPosition;
      out vec3 vEye;
      out vec3 vAxis;
      out float vOrthographic;

      void main() {
        mat4 back = inverse(modelViewMatrix);
        vPosition = position;
        vEye = (back * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        vAxis = normalize((back * vec4(0.0, 0.0, -1.0, 0.0)).xyz);
        vOrthographic = projectionMatrix[3][3];
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp sampler3D;
      ${FOG}
      ${LIGHT_CHUNK}

      uniform mat4 modelViewMatrix;
      uniform mat4 projectionMatrix;
      uniform mat3 normalMatrix;
      uniform sampler3D regionFieldA;
      uniform sampler3D regionFieldB;
      uniform vec3 regionShapeA;
      uniform vec3 regionShapeB;
      uniform sampler2D regionPalette;
      uniform float regionMix;
      uniform sampler3D regionCurve;
      uniform vec4 regionWeights;
      uniform float regionCurved;
      uniform float regionLevel;
      uniform float regionFade;
      uniform float regionStep;
      uniform float regionReach;
      uniform float regionInvert;
      uniform vec4 regionSolid;
      uniform float regionSkip;
      uniform highp sampler2D regionSurfaces;
      uniform vec4 regionWindow;
      uniform vec2 pixel;
      uniform mat3 toFrac;

      in vec3 vPosition;
      in vec3 vEye;
      in vec3 vAxis;
      in float vOrthographic;

      #ifdef SURFACE_PASS
      // The nearest surface for the outline (\`RegionOutlinePass\`): its region number on each frame of the step, view
      // depth and kind (1 wall, 2 cut face; 0, cleared, nothing); and the line's own colour and fade.
      layout(location = 0) out vec4 surface;
      layout(location = 1) out vec4 tone;
      #else
      out vec4 fragment;
      #endif

      float field(vec3 f) {
        vec3 t = f.zyx;
        if (regionCurved > 0.5) return clamp(dot(texture(regionCurve, t), regionWeights), 0.0, 1.0);
        return mix(texture(regionFieldA, t).r, texture(regionFieldB, t).r, regionMix);
      }

      vec4 paletteAt(float label, bool second) {
        return texelFetch(regionPalette, ivec2(int(label * 255.0 + 0.5), second ? 1 : 0), 0);
      }

      float smoothLabel(vec3 f, bool second);
      float cellLabelIn(vec3 f, bool second);

      // The region of the grid cell a point is in: cheap, for the march, where only "inside a drawn region" matters.
      float cellLabel(vec3 f) {
        return cellLabelIn(f, regionMix >= 0.5);
      }

      float cellLabelIn(vec3 f, bool second) {
        vec3 shape = second ? regionShapeB : regionShapeA;
        ivec3 cell = clamp(ivec3(floor(f * shape)), ivec3(0), ivec3(shape) - 1).zyx;
        return second ? texelFetch(regionFieldB, cell, 0).g : texelFetch(regionFieldA, cell, 0).g;
      }

      // The region a point is in, drawn smooth: each of the eight cells around it votes for its region, by how near
      // it is (the trilinear weight) and how much of its own neighbourhood its region holds (B). The winner's line
      // through the grid is a smooth surface rather than the cells' staircase.
      float smoothLabel(vec3 f, bool second) {
        vec3 shape = second ? regionShapeB : regionShapeA;
        vec3 p = f * shape - 0.5;
        ivec3 base = ivec3(floor(p));
        vec3 w = p - vec3(base);
        float labels[8];
        float scores[8];
        int n = 0;
        for (int c = 0; c < 8; c++) {
          ivec3 step_ = ivec3(c & 1, (c >> 1) & 1, (c >> 2) & 1);
          ivec3 cell = clamp(base + step_, ivec3(0), ivec3(shape) - 1).zyx;
          vec4 t = second ? texelFetch(regionFieldB, cell, 0) : texelFetch(regionFieldA, cell, 0);
          if (t.g <= 0.0) continue;
          vec3 near_ = mix(1.0 - w, w, vec3(step_));
          float vote = near_.x * near_.y * near_.z * max(t.b, 1.0 / 255.0);
          int k = 0;
          for (; k < n; k++) if (abs(labels[k] - t.g) < 0.5 / 255.0) break;
          if (k == n) { labels[k] = t.g; scores[k] = 0.0; n++; }
          scores[k] += vote;
        }
        float best = -1.0;
        float label = 0.0;
        for (int k = 0; k < n; k++) if (scores[k] > best) { best = scores[k]; label = labels[k]; }
        return label;
      }

      float labelAt(vec3 f) {
        return smoothLabel(f, regionMix >= 0.5);
      }

      // Whether a point is inside a region that is drawn (a hidden region lets the ray through to what is behind it).
      bool shown(vec3 f) {
        if (field(f) < regionLevel) return false;
        bool near_ = regionMix >= 0.5;
        // A region on only one frame of the step is held whole and faded, so it is looked for in both.
        return paletteAt(cellLabelIn(f, near_), near_).a > 0.004 || paletteAt(cellLabelIn(f, !near_), !near_).a > 0.004;
      }

      // Whether a point is inside what is drawn: a drawn region, or, turned inside out, the solid around them.
      bool inside(vec3 f) {
        return (regionInvert > 0.5) != shown(f);
      }

      void main() {
        bool flat_ = vOrthographic > 0.5;
        vec3 dir = flat_ ? vAxis : normalize(vPosition - vEye);
        vec3 origin = flat_ ? vPosition - dir * regionReach : vEye;
        vec3 o = toFrac * origin;
        vec3 d = toFrac * dir;
        vec3 safe = vec3(abs(d.x) < 1e-12 ? 1e-12 : d.x, abs(d.y) < 1e-12 ? 1e-12 : d.y, abs(d.z) < 1e-12 ? 1e-12 : d.z);
        vec3 t0 = -o / safe;
        vec3 t1 = (vec3(1.0) - o) / safe;
        vec3 low = min(t0, t1);
        vec3 high = max(t0, t1);
        float near = max(max(low.x, low.y), max(low.z, 0.0));
        float far = min(min(high.x, high.y), high.z);
        if (far <= near) discard;

        float t = near;
        #ifndef SURFACE_PASS
        // Outlined, the surface pass has already found the nearest surface along this pixel's ray, of every cell and
        // every set on screen: no ray meets a surface nearer than it. So a ray that meets none is done at once, a
        // cell it leaves before reaching it is too, and every other starts a few steps short of it rather than
        // marching the empty space in front (half-float depth, so the margin grows with the distance).
        if (regionSkip > 0.5) {
          ivec2 at = clamp(ivec2(gl_FragCoord.xy - regionWindow.xy), ivec2(0), ivec2(regionWindow.zw) - 1);
          vec4 nearest = texelFetch(regionSurfaces, at, 0);
          if (nearest.a < 0.5) discard;
          float d0 = -(modelViewMatrix * vec4(origin, 1.0)).z;
          float d1 = -(modelViewMatrix * vec4(dir, 0.0)).z;
          float margin = 3.0 * regionStep + 0.004 * nearest.b;
          float from_ = (nearest.b - margin - d0) / max(d1, 1e-6);
          if (from_ > far) discard;
          if (from_ > near && !inside(o + d * from_)) t = from_;
        }
        #endif
        float before = t;
        bool entry = t == near && inside(o + d * t);
        bool hit = entry;
        for (int i = 0; i < 2048 && !hit; i++) {
          before = t;
          t += regionStep;
          if (t > far) break;
          hit = inside(o + d * t);
        }
        if (!hit) discard;
        if (!entry) {
          float a = before;
          float b = t;
          for (int k = 0; k < 6; k++) {
            float m = 0.5 * (a + b);
            if (inside(o + d * m)) b = m; else a = m;
          }
          t = b;
        }
        vec3 f = o + d * t;
        // The colour crosses from the step's first frame's to its second's, rather than switching halfway; a region on
        // only one of the two frames fades in or out over the step, its shape held.
        // Each frame's region here, found once (the smoothed vote reads eight cells) and used for the colour, the far
        // side and the outline alike. A frame the step does not show (a still frame, or either end of a step) is not
        // looked up, nor is either in channels, whose solid is one colour.
        float across = smoothstep(0.0, 1.0, regionMix);
        float firstAt = 1.0 / 255.0;
        float secondAt = 1.0 / 255.0;
        vec4 first = vec4(1.0);
        vec4 second = vec4(1.0);
        if (regionInvert < 0.5) {
          if (across < 1.0) { firstAt = smoothLabel(f, false); first = paletteAt(firstAt, false); } else first = vec4(0.0);
          if (across > 0.0) { secondAt = smoothLabel(f, true); second = paletteAt(secondAt, true); } else second = vec4(0.0);
        }
        vec4 colour = first.a < 0.004 ? vec4(second.rgb, second.a * across)
          : second.a < 0.004 ? vec4(first.rgb, first.a * (1.0 - across)) : mix(first, second, across);
        // The solid is one colour, at the fill's opacity.
        if (regionInvert > 0.5) colour = regionSolid;
        colour.a *= regionFade;
        if (colour.a < 0.004) discard;
        // The frame whose region this is: the near one, unless the region is on the other frame only.
        bool own = first.a < 0.004 || (second.a >= 0.004 && regionMix >= 0.5);
        float regionLabel = own ? secondAt : firstAt;

        vec4 view = modelViewMatrix * vec4(origin + dir * t, 1.0);
        vec4 clip = projectionMatrix * view;
        gl_FragDepth = clamp(0.5 * clip.z / clip.w + 0.5, 0.0, 1.0);

        #ifdef SURFACE_PASS
        // The channels' solid is one body; a region is its number on each frame of the step.
        float firstLabel = floor((across < 1.0 ? firstAt : secondAt) * 255.0 + 0.5);
        float secondLabel = floor((across > 0.0 ? secondAt : firstAt) * 255.0 + 0.5);
        surface = vec4(firstLabel, secondLabel, -view.z, entry ? 2.0 : 1.0);
        tone = vec4(fogged(colour.rgb * ${OUTLINE_SHADE.toFixed(2)}, -view.z), regionFade * clamp(groupOpacity, 0.0, 1.0));
        return;
        #else

        // The far side of the same region along the ray, seen through its near side.
        float back = t;
        bool leaves = false;
        for (int i = 0; i < 2048; i++) {
          back += regionStep;
          if (back > far) break;
          vec3 g = o + d * back;
          if (regionInvert > 0.5 ? !inside(g)
              : field(g) < regionLevel || abs(cellLabelIn(g, own) - regionLabel) > 0.5 / 255.0) { leaves = true; break; }
        }

        vec3 h = 1.0 / mix(regionShapeA, regionShapeB, step(0.5, regionMix));
        vec3 gradient = vec3(
          field(f + vec3(h.x, 0.0, 0.0)) - field(f - vec3(h.x, 0.0, 0.0)),
          field(f + vec3(0.0, h.y, 0.0)) - field(f - vec3(0.0, h.y, 0.0)),
          field(f + vec3(0.0, 0.0, h.z)) - field(f - vec3(0.0, 0.0, h.z))
        ) / (2.0 * h);
        vec3 slope = transpose(toFrac) * gradient;
        float outward = regionInvert > 0.5 ? 1.0 : -1.0;
        vec3 normal = entry || dot(slope, slope) < 1e-12 ? -dir : outward * normalize(slope);
        vec3 facing = normalize(normalMatrix * normal);

        float near_ = colour.a * groupOpacity;
        // The outer surface (the cavity's wall) deeper than its colour; a face the cell box cuts the region at shows
        // its inside, lighter.
        vec3 shaded = entry ? mix(colour.rgb, vec3(1.0), ${INNER_LIGHTEN.toFixed(2)})
                            : colour.rgb * ${OUTER_SHADE.toFixed(2)} * lambert(facing);
        vec3 rgb = shaded;
        float alpha = near_;
        if (leaves) {
          vec3 g = o + d * back;
          vec3 inward = vec3(
            field(g + vec3(h.x, 0.0, 0.0)) - field(g - vec3(h.x, 0.0, 0.0)),
            field(g + vec3(0.0, h.y, 0.0)) - field(g - vec3(0.0, h.y, 0.0)),
            field(g + vec3(0.0, 0.0, h.z)) - field(g - vec3(0.0, 0.0, h.z))
          );
          vec3 backSlope = transpose(toFrac) * inward;
          vec3 backNormal = dot(backSlope, backSlope) < 1e-12 ? dir : -outward * normalize(backSlope);
          vec3 inner = mix(colour.rgb, vec3(1.0), ${INNER_LIGHTEN.toFixed(2)}) * lambert(normalize(normalMatrix * backNormal));
          float far_ = colour.a * groupOpacity;
          alpha = near_ + (1.0 - near_) * far_;
          rgb = (near_ * shaded + (1.0 - near_) * far_ * inner) / max(alpha, 1e-4);
        }
        fragment = vec4(fogged(rgb, -view.z), alpha);
        #endif
      }
    `,
  });
  return material;
}

/** One set of regions on screen: a box, its material, and which frames its two textures hold. */
class RegionDraw {
  /** One box a cell, each with its own material holding the same uniforms but its own opacity. */
  meshes: Mesh[] = [];
  /** The uniforms every cell's material shares. */
  readonly material: ShaderMaterial;
  private readonly box: BufferGeometry;
  private readonly palette: DataTexture;
  private readonly held: [number, number] = [-1, -1];
  /** The four frames the curve texture holds, as `prev,from,to,next`, and the step weights along them. */
  private curveKey = "";
  private readonly weights = new Float64Array(4);
  /** The fade eased between, and when: arriving from 0 to 1, leaving back to 0. */
  private motion: { from: number; to: number; began: number; duration: number; done?: () => void } | null = null;

  constructor(public volume: RegionVolume, values: Partial<SceneUniforms>, skip: SurfaceSlots | null = null) {
    this.material = regionMaterial(values, volume.matrix, skip);
    const spacing = Math.min(...volume.frames.flatMap((frame) => frame
      ? fieldShape(frame.grid).map((n, axis) => Math.hypot(...volume.matrix[axis]) / n) : []));
    this.material.uniforms.regionStep.value = 0.5 * (Number.isFinite(spacing) ? spacing : 0.5);
    this.palette = new DataTexture(new Uint8Array(256 * 2 * 4), 256, 2, RGBAFormat, UnsignedByteType);
    this.palette.minFilter = NearestFilter;
    this.palette.magFilter = NearestFilter;
    this.palette.needsUpdate = true;
    this.material.uniforms.regionPalette.value = this.palette;
    this.box = cellBox(volume.matrix);
    this.dress(volume);
    this.lay(volume.cells, volume.outline);
  }

  /** Draw the regions themselves, or turned inside out as the solid around them. */
  private dress(volume: RegionVolume): void {
    const uniforms = this.material.uniforms;
    uniforms.regionInvert.value = volume.inverse ? 1 : 0;
    const rgb = volume.inverse ? channels(volume.inverse.color) : null;
    if (rgb && volume.inverse) {
      (uniforms.regionSolid.value as Vector4).set(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255,
        Math.max(0, Math.min(1, volume.inverse.opacity)));
    }
  }

  /** Take `volume`'s colours and opacities for the same grids, without the regions arriving again. */
  repaint(volume: RegionVolume): void {
    this.volume = volume;
    const held = [...this.held] as [number, number];
    this.held[0] = this.held[1] = -1;
    if (held[0] >= 0) this.hold(0, held[0]);
    if (held[1] >= 0) this.hold(1, held[1]);
    this.dress(volume);
    this.lay(volume.cells, volume.outline);
  }

  /**
   * Draw the regions in these cells, at these opacities; outlined, each cell also marches them on
   * `REGION_SURFACE_LAYER` into the outline's surface buffer (`gl/region-outline.ts`).
   */
  lay(cells: RegionVolume["cells"], outline: RegionOutline | null | undefined): void {
    for (const mesh of this.meshes) {
      mesh.removeFromParent();
      if (mesh.material !== this.material) (mesh.material as ShaderMaterial).dispose();
    }
    this.surfaces = [];
    const base = this.material;
    const made = (group: { value: number }, surface: boolean) => {
      const material = new ShaderMaterial({
        glslVersion: base.glslVersion,
        vertexShader: base.vertexShader,
        fragmentShader: base.fragmentShader,
        transparent: surface ? false : base.transparent,
        depthWrite: surface ? true : base.depthWrite,
        depthTest: base.depthTest,
        side: base.side,
        // The surface pass makes the buffer the fill reads, so it never reads it.
        uniforms: { ...base.uniforms, groupOpacity: group,
          ...(surface ? { regionSkip: { value: 0 }, regionSurfaces: { value: null } } : {}) },
        ...(surface ? { defines: { SURFACE_PASS: "" }, blending: NoBlending } : {}),
      });
      const mesh = new Mesh(this.box, material);
      followViewport(mesh, material);
      mesh.frustumCulled = false;
      mesh.renderOrder = REGION_ORDER;
      if (surface) {
        mesh.layers.set(REGION_SURFACE_LAYER);
        this.surfaces.push(mesh);
      }
      return mesh;
    };
    this.meshes = cells.filter((cell) => cell.opacity > 0).flatMap((cell) => {
      const group = { value: cell.opacity };
      const meshes = outline ? [made(group, false), made(group, true)] : [made(group, false)];
      for (const mesh of meshes) mesh.position.set(cell.offset[0], cell.offset[1], cell.offset[2]);
      return meshes;
    });
  }

  /** The cells' surface meshes, marched for the outline; none when the regions are not outlined. */
  surfaces: Mesh[] = [];

  /** Half the distance between two grid points, Å: how far the march steps. */
  get step(): number {
    return this.material.uniforms.regionStep.value as number;
  }

  materials(): ShaderMaterial[] {
    return this.meshes.map((mesh) => mesh.material as ShaderMaterial);
  }

  /** Draw `phase` of the way from frame `from` to frame `to` (one frame's regions on every frame of a still). */
  place(from: number, to: number, phase: number): void {
    const count = this.volume.frames.length;
    const clamp = (frame: number) => (count === 1 ? 0 : Math.max(0, Math.min(count - 1, frame)));
    from = clamp(from);
    to = clamp(to);
    let mix = phase;
    if (this.held[0] === from && this.held[1] === to) mix = phase;
    else if (this.held[0] === to && this.held[1] === from) mix = 1 - phase;
    else if (this.held[0] === from) this.hold(1, to);
    else if (this.held[1] === from) { this.hold(0, to); mix = 1 - phase; }
    else if (this.held[0] === to) { this.hold(1, from); mix = 1 - phase; }
    else if (this.held[1] === to) this.hold(0, from);
    else { this.hold(0, from); this.hold(1, to); }
    this.material.uniforms.regionMix.value = from === to ? (this.held[0] === from ? 0 : 1) : mix;
    this.prepare(from, to);
    this.curve(from, to, phase);
  }

  /** Make the fields of the frames the playhead reaches next, ahead of it (both ways from a still frame). */
  private prepare(from: number, to: number): void {
    const ways = from === to ? [1, -1] : [to > from ? 1 : -1];
    for (const way of ways) {
      for (let reach = 1; reach <= FIELDS_AHEAD; reach += 1) {
        const frame = this.volume.frames[to + way * reach];
        if (frame && !fieldReady(frame.grid)) void prepareField(frame.grid);
      }
    }
  }

  /**
   * Put the step's four frames, the one before, its two and the one after (in the direction it is played), in the
   * curve texture, and weight them as the atoms' curve does; a still frame, or grids of different shapes, mix two.
   */
  private curve(from: number, to: number, phase: number): void {
    const uniforms = this.material.uniforms;
    const count = this.volume.frames.length;
    if (count < 2 || this.volume.direct) {
      uniforms.regionCurved.value = 0;
      return;
    }
    const ahead = to > from ? 1 : -1;
    const clamp = (frame: number) => Math.max(0, Math.min(count - 1, frame));
    // A frame at rest reads the same smoothed field the steps either side of it pass through, so stopping or starting
    // changes nothing on screen.
    const four = from === to ? [from, from, from, from] : [clamp(from - ahead), from, to, clamp(to + ahead)];
    const key = four.join(",");
    if (key !== this.curveKey) {
      const packed = packedCurve(this.volume, four);
      if (!packed) {
        uniforms.regionCurved.value = 0;
        return;
      }
      let texture = uniforms.regionCurve.value as Data3DTexture;
      const [n0, n1, n2] = fieldShape(this.volume.frames[from]!.grid);
      // A texture's storage is fixed at its first upload, so one of another size is a new texture.
      if (texture.image.width !== n2 || texture.image.height !== n1 || texture.image.depth !== n0) {
        texture.dispose();
        uniforms.regionCurve.value = texture = fieldTexture();
      }
      texture.image = { data: packed, width: n2, height: n1, depth: n0 };
      texture.needsUpdate = true;
      this.curveKey = key;
      if (to + ahead >= 0 && to + ahead < count) prepareAhead(this.volume, [from, to, to + ahead, clamp(to + 2 * ahead)]);
    }
    const [w0, w1, w2, w3] = pathWeights(from === to ? 0 : phase, this.weights);
    (uniforms.regionWeights.value as Vector4).set(w0, w1, w2, w3);
    uniforms.regionCurved.value = 1;
  }

  private hold(slot: 0 | 1, frame: number): void {
    const texture = this.material.uniforms[slot ? "regionFieldB" : "regionFieldA"].value as Data3DTexture;
    const shape = this.material.uniforms[slot ? "regionShapeB" : "regionShapeA"].value as Vector3;
    const drawn = this.volume.frames[frame];
    if (drawn) {
      const [n0, n1, n2] = fieldShape(drawn.grid);
      texture.image = { data: fieldOf(drawn.grid), width: n2, height: n1, depth: n0 };
      shape.set(n0, n1, n2);
    } else {
      texture.image = { data: EMPTY, width: 1, height: 1, depth: 1 };
      shape.set(1, 1, 1);
    }
    texture.needsUpdate = true;
    const row = this.palette.image.data as Uint8Array;
    row.fill(0, slot * 1024, slot * 1024 + 1024);
    drawn?.colors.forEach((color, at) => {
      const rgb = color ? channels(color) : null;
      if (!rgb || at + 1 > 255) return;
      const opacity = Math.max(0, Math.min(1, drawn.opacities?.[at] ?? 1));
      row.set([rgb[0], rgb[1], rgb[2], Math.max(1, Math.round(255 * opacity))], slot * 1024 + 4 * (at + 1));
    });
    this.palette.needsUpdate = true;
    this.held[slot] = frame;
  }

  /** Fade the regions from `from` to `to` (0 none, 1 whole) over `duration` ms, then call `done`. */
  ease(from: number, to: number, now: number, duration: number, done?: () => void): void {
    this.motion = duration > 0 ? { from, to, began: now, duration, done } : null;
    this.material.uniforms.regionFade.value = duration > 0 ? from : to;
    if (duration <= 0) done?.();
  }

  /** Bring the fade to `now`; true while it is still moving. */
  tick(now: number): boolean {
    const motion = this.motion;
    if (!motion) return false;
    const share = Math.min(1, (now - motion.began) / motion.duration);
    const eased = share * share * (3 - 2 * share);
    this.material.uniforms.regionFade.value = motion.from + (motion.to - motion.from) * eased;
    if (share < 1) return true;
    this.motion = null;
    motion.done?.();
    return false;
  }

  dispose(): void {
    for (const mesh of this.meshes) {
      mesh.removeFromParent();
      (mesh.material as ShaderMaterial).dispose();
    }
    this.box.dispose();
    for (const name of ["regionFieldA", "regionFieldB", "regionCurve"]) (this.material.uniforms[name].value as Data3DTexture).dispose();
    this.palette.dispose();
    this.material.dispose();
  }
}

/** Drawn after every other translucent layer: what it covers has been drawn, and it is cut by the opaque depth. */
const REGION_ORDER = 30;

/**
 * The regions one viewer draws, kept across the rebuilds of the layer they stand in, so a restyle redraws nothing
 * and a new answer's regions arrive while the last answer's leave.
 */
export class RegionStage {
  private current: RegionDraw | null = null;
  private leaving: RegionDraw[] = [];
  /** A step from one frame's regions to the next's in flight: where it lands, and how it moves there. */
  private stepping: { target: RegionVolume; values: Partial<SceneUniforms>; began: number; duration: number;
    curve: (phase: number) => number } | null = null;
  private frame: [number, number, number] = [0, 0, 0];
  private running = 0;
  private readonly listeners = new Set<() => void>();
  /** The outline of every set of regions on screen, one pass for the viewer (`gl/region-outline.ts`). */
  private readonly outline = new RegionOutlinePass();

  constructor(private readonly redraw: () => void) {}

  /** Hand the outline the sets of regions now on screen, in the arriving set's style. */
  private outlined(): void {
    const draws = [...this.leaving, ...(this.current ? [this.current] : [])];
    const lead = this.current ?? this.leaving[this.leaving.length - 1] ?? null;
    const style = lead?.volume.outline ?? null;
    this.outline.set(style, style ? draws.flatMap((draw) => draw.surfaces) : [], lead?.volume.matrix ?? null,
      lead?.step ?? 0.3, lead?.material ?? null);
  }

  /** Call `listener` whenever a new set of regions is made, so the layer standing them adds its mesh. */
  onChange(listener: () => void): void {
    this.listeners.add(listener);
  }

  offChange(listener: () => void): void {
    this.listeners.delete(listener);
  }

  /** Show `volume` (null: none), arriving over `duration` ms when its regions are not the ones on screen. */
  show(volume: RegionVolume | null, values: Partial<SceneUniforms>, duration: number): void {
    const now = performance.now();
    // The regions a step in flight is moving to, drawn again (a restyle, the same frame redrawn), leave it moving;
    // anything else lands it at once, so what follows starts from the frame it was stepping to.
    if (this.stepping && volume && sameRegions(this.stepping.target, volume)) {
      this.stepping.target = volume;
      this.stepping.values = values;
      return;
    }
    if (this.stepping) {
      const { target, values: landing } = this.stepping;
      this.stepping = null;
      this.current?.dispose();
      this.current = new RegionDraw(target, landing, this.outline.slots);
      this.current.place(...this.frame);
      this.current.ease(1, 1, now, 0);
    }
    if (this.current && volume && sameRegions(this.current.volume, volume)) {
      this.current.repaint(volume);
      this.outlined();
      for (const listener of this.listeners) listener();
      return;
    }
    if (this.current) {
      const going = this.current;
      this.leaving.push(going);
      going.ease(going.material.uniforms.regionFade.value as number, 0, now, duration, () => {
        this.leaving = this.leaving.filter((one) => one !== going);
        going.dispose();
        this.outlined();
      });
    }
    this.current = volume ? new RegionDraw(volume, values, this.outline.slots) : null;
    this.current?.place(...this.frame);
    this.current?.ease(0, 1, now, duration);
    this.outlined();
      for (const listener of this.listeners) listener();
    this.animate();
  }

  /**
   * Step from the regions on screen to `volume`'s, one frame to one frame, by moving each region's surface from the
   * one to the other over `duration` ms along `curve`, rather than fading one set out and the other in: a step
   * between two frames of a followed run whose cell changes, where each frame is a scene of its own (user,
   * 2026-11-06: "the sphere and fill always have the fade in and out animation between frames causing it to flash").
   * Anything else is shown as `show` shows it.
   */
  step(volume: RegionVolume | null, values: Partial<SceneUniforms>, duration: number, curve: (phase: number) => number): void {
    const from = this.stepping ? this.stepping.target.frames[0] : this.current?.volume.frames.length === 1 ? this.current.volume.frames[0] : null;
    const to = volume?.frames.length === 1 ? volume.frames[0] : null;
    if (!volume || !from || !to || duration <= 0) {
      this.stepping = null;
      this.show(volume, values, duration);
      return;
    }
    const now = performance.now();
    const moving = new RegionDraw({ ...volume, frames: [from, to], direct: true }, values, this.outline.slots);
    moving.place(0, 1, 0);
    moving.ease(1, 1, now, 0);
    this.current?.dispose();
    this.current = moving;
    this.stepping = { target: volume, values, began: now, duration, curve };
    this.outlined();
      for (const listener of this.listeners) listener();
    this.animate();
  }

  place(from: number, to: number, phase: number): void {
    this.frame = [from, to, phase];
    if (!this.stepping) this.current?.place(from, to, phase);
  }

  /** Bring a step to `now`; once it lands, the frame it landed on is drawn as itself. True while it is still moving. */
  private advance(now: number): boolean {
    const stepping = this.stepping;
    if (!stepping || !this.current) return false;
    const share = Math.min(1, (now - stepping.began) / stepping.duration);
    this.current.place(0, 1, stepping.curve(share));
    if (share < 1) return true;
    this.stepping = null;
    const landed = new RegionDraw(stepping.target, stepping.values, this.outline.slots);
    landed.place(...this.frame);
    landed.ease(1, 1, now, 0);
    this.current.dispose();
    this.current = landed;
    this.outlined();
      for (const listener of this.listeners) listener();
    return false;
  }

  meshes(): Mesh[] {
    return [...[...this.leaving, ...(this.current ? [this.current] : [])].flatMap((draw) => draw.meshes),
      this.outline.hook, this.outline.mesh];
  }

  materials(): ShaderMaterial[] {
    return [...this.leaving, ...(this.current ? [this.current] : [])].flatMap((draw) => draw.materials());
  }

  private animate(): void {
    if (this.running) return;
    const step = () => {
      const now = performance.now();
      let moving = this.advance(now);
      for (const draw of [...this.leaving, ...(this.current ? [this.current] : [])]) moving = draw.tick(now) || moving;
      this.redraw();
      this.running = moving ? requestAnimationFrame(step) : 0;
    };
    this.running = requestAnimationFrame(step);
  }

  dispose(): void {
    if (this.running) cancelAnimationFrame(this.running);
    this.running = 0;
    this.stepping = null;
    for (const draw of [...this.leaving, ...(this.current ? [this.current] : [])]) draw.dispose();
    this.leaving = [];
    this.current = null;
    this.outline.hook.removeFromParent();
    this.outline.mesh.removeFromParent();
    this.outline.dispose();
  }
}

function sameRegions(a: RegionVolume, b: RegionVolume): boolean {
  return a.frames.length === b.frames.length && a.matrix.flat().join() === b.matrix.flat().join() &&
    a.frames.every((frame, at) => {
      const other = b.frames[at];
      return frame === other || (frame !== null && other !== null && frame.grid === other.grid);
    });
}
