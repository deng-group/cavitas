import { BackSide, GLSL3, Matrix3, ShaderMaterial, Vector2, Vector3, Vector4 } from "three";
import { FOG, LIGHT_CHUNK, shared, type SceneUniforms } from "./imposters";
import type { SurfaceSlots } from "./region-outline";
const REST = 0.5, OUTLINE_SHADE = 0.45, OUTER_SHADE = 0.7, INNER_LIGHTEN = 0.55;
import { CREASE_GLSL, CREASE_REACH, CUBIC_GLSL, CUBIC_SLOPE_GLSL, OCCLUSION_GLSL, OCCLUSION_DARKEN, OCCLUSION_VEIL, RIM_POWER, RIM_VEIL, SECTION_LIGHTEN } from "../surface-shading";
import { REGION_SAMPLING } from "./region-sampling";
import { fieldTexture } from "./region-textures";
export function regionMaterial(values: Partial<SceneUniforms>, matrix: number[][], skip: SurfaceSlots | null): ShaderMaterial {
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
      regionLow: { value: new Vector3() }, regionHigh: { value: new Vector3(1,1,1) },
      regionCut: { value: new Vector4() }, regionCutOn: { value: 0 }, regionHoles: { value: false },
      // The crease line (surface-shading.ts): half its width in device pixels (0, none), its colour (w 1) or each surface's own darkened (w 0), and its opacity; set for each draw (gl/region-detail.ts).
      regionCrease: { value: 0 }, regionLine: { value: new Vector4(0, 0, 0, 0) }, regionLineOpacity: { value: 1 },
      regionOpacity: { value: null },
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
      uniform vec3 regionLow, regionHigh;
      uniform vec4 regionCut;
      uniform float regionCutOn;
      uniform bool regionHoles;
      uniform float regionCrease, regionLineOpacity;
      uniform vec4 regionLine;
      uniform sampler3D regionOpacity;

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

      vec4 paletteAt(float label, bool second) {
        return texelFetch(regionPalette, ivec2(int(label * 255.0 + 0.5), second ? 1 : 0), 0);
      }

      ${REGION_SAMPLING}

      float surfaceSolid(vec3 g) { float solid = smoothstep(regionLevel - 0.12, regionLevel + 0.12, softField(g)); return regionInvert > 0.5 ? 1.0 - solid : solid; }
      bool surfaceOpen(vec3 g, vec3 point) {
        return any(lessThan(g, regionLow)) || any(greaterThan(g, regionHigh)) || (regionCutOn > 0.5 && dot(regionCut.xyz, point) - regionCut.w > 0.0) || (regionHoles && cellOpacity(g) <= 0.0);
      }
      ${OCCLUSION_GLSL}
      ${CUBIC_GLSL}
      ${CUBIC_SLOPE_GLSL}
      const vec4 INSIDENESS = vec4(1.0, 0.0, 0.0, 0.0);
      // The field as the crease line reads it: smooth (surface-shading.ts), so the wall is lined as a smooth body.
      float surfaceField(vec3 g) {
        if (regionCurved > 0.5) return clamp(cubicRead(regionCurve, g.zyx, vec3(textureSize(regionCurve, 0)), regionWeights), 0.0, 1.0);
        if (regionMix <= 0.0) return cubicRead(regionFieldA, g.zyx, regionShapeA.zyx, INSIDENESS);
        if (regionMix >= 1.0) return cubicRead(regionFieldB, g.zyx, regionShapeB.zyx, INSIDENESS);
        return mix(cubicRead(regionFieldA, g.zyx, regionShapeA.zyx, INSIDENESS), cubicRead(regionFieldB, g.zyx, regionShapeB.zyx, INSIDENESS), regionMix);
      }
      // The smooth field's slope across the cell (per unit of fractional position), exactly (cubicSlope).
      vec3 fieldSlope(vec3 g) {
        if (regionCurved > 0.5) { vec3 size = vec3(textureSize(regionCurve, 0)); return (cubicSlope(regionCurve, g.zyx, size, regionWeights) * size).zyx; }
        if (regionMix <= 0.0) return (cubicSlope(regionFieldA, g.zyx, regionShapeA.zyx, INSIDENESS) * regionShapeA.zyx).zyx;
        if (regionMix >= 1.0) return (cubicSlope(regionFieldB, g.zyx, regionShapeB.zyx, INSIDENESS) * regionShapeB.zyx).zyx;
        return mix((cubicSlope(regionFieldA, g.zyx, regionShapeA.zyx, INSIDENESS) * regionShapeA.zyx).zyx, (cubicSlope(regionFieldB, g.zyx, regionShapeB.zyx, INSIDENESS) * regionShapeB.zyx).zyx, regionMix);
      }
      const float CREASE_STEP = ${CREASE_REACH.toFixed(2)};
      ${CREASE_GLSL}

      void main() {
        bool flat_ = vOrthographic > 0.5;
        vec3 dir = flat_ ? vAxis : normalize(vPosition - vEye);
        vec3 origin = flat_ ? vPosition - dir * regionReach : vEye;
        vec3 o = toFrac * origin;
        vec3 d = toFrac * dir;
        vec3 safe = vec3(abs(d.x) < 1e-12 ? 1e-12 : d.x, abs(d.y) < 1e-12 ? 1e-12 : d.y, abs(d.z) < 1e-12 ? 1e-12 : d.z);
        vec3 t0 = (regionLow-o) / safe;
        vec3 t1 = (regionHigh-o) / safe;
        vec3 low = min(t0, t1);
        vec3 high = max(t0, t1);
        float near = max(max(low.x, low.y), max(low.z, 0.0));
        float far = min(min(high.x, high.y), high.z);
        if (regionCutOn > 0.5) {
          float side=dot(regionCut.xyz,origin)-regionCut.w, rate=dot(regionCut.xyz,dir);
          if(abs(rate)<1e-12){if(side>0.0){discard;return;}}
          else if(rate>0.0)far=min(far,-side/rate);else near=max(near,-side/rate);
        }
        if (far <= near) { discard; return; }

        float t = near;
        #ifndef SURFACE_PASS
        // Outlined, the surface pass has already found the nearest surface along this pixel's ray, of every cell and
        // every set on screen: no ray meets a surface nearer than it. So a ray that meets none is done at once, a
        // cell it leaves before reaching it is too, and every other starts a few steps short of it rather than
        // marching the empty space in front (half-float depth, so the margin grows with the distance).
        if (regionSkip > 0.5) {
          ivec2 at = clamp(ivec2(gl_FragCoord.xy - regionWindow.xy), ivec2(0), ivec2(regionWindow.zw) - 1);
          vec4 nearest = texelFetch(regionSurfaces, at, 0);
          if (nearest.a < 0.5) { discard; return; }
          float d0 = -(modelViewMatrix * vec4(origin, 1.0)).z;
          float d1 = -(modelViewMatrix * vec4(dir, 0.0)).z;
          float margin = 3.0 * regionStep + 0.004 * nearest.b;
          float from_ = (nearest.b - margin - d0) / max(d1, 1e-6);
          if (from_ > far) { discard; return; }
          if (from_ > near && !inside(o + d * from_)) t = from_;
        }
        #endif
        float before = t;
        float past = within(o + d * t);
        float pastBefore = past;
        bool entry = t == near && isInside(past);
        bool hit = entry;
        for (int i = 0; i < int(ceil((far-near)/regionStep))+1 && !hit; i++) {
          before = t;
          pastBefore = past;
          t += regionStep;
          if (t > far) break;
          past = within(o + d * t);
          hit = isInside(past);
        }
        if (!hit) { discard; return; }
        if (!entry) {
          // The crossing between the last sample outside and the first inside. The field is flat pieces along the ray, so the chord through the two lands on the crossing where they share a piece; two reads, each replacing the end on its own side, close on it where they do not. Six halvings read six times to come within a sixty-fourth of a step.
          float a = before;
          float b = t;
          for (int k = 0; k < 2; k++) {
            float m = a + (b - a) * clamp(pastBefore / (pastBefore - past), 0.0, 1.0);
            float pastM = within(o + d * m);
            if (isInside(pastM)) { b = m; past = pastM; } else { a = m; pastBefore = pastM; }
          }
          t = a + (b - a) * clamp(pastBefore / (pastBefore - past), 0.0, 1.0);
        }
        vec3 f = o + d * t;
        // The colour crosses from the step's first frame's to its second's, rather than switching halfway; a region on
        // only one of the two frames fades in or out over the step, its shape held.
        // Each frame's region here, found once (the tetrahedral vote reads four vertices) and used for the colour, the far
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
        if (colour.a < 0.004) { discard; return; }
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
        tone = vec4(fogged(colour.rgb * ${OUTLINE_SHADE.toFixed(2)}, -view.z), regionFade * clamp(groupOpacity * cellOpacity(f), 0.0, 1.0));
        return;
        #else

        // The far side of the same region along the ray, seen through its near side.
        float back = t;
        bool leaves = false;
        for (int i = 0; i < int(ceil((far-t)/regionStep))+1; i++) {
          back += regionStep;
          if (back > far) break;
          vec3 g = o + d * back;
          if (regionInvert > 0.5 ? !inside(g)
              : field(g) < regionLevel || abs(cellLabelIn(g, own) - regionLabel) > 0.5 / 255.0) { leaves = true; break; }
        }

        vec3 facing = vec3(0.0,0.0,1.0);
        float outward = regionInvert > 0.5 ? 1.0 : -1.0;
        // How enclosed the wall is here (surface-shading.ts): a tunnel's inside reads darker than an open face.
        float enclosed = 0.0, rim = 0.0, ink = 0.0;
        float pixelWorld = (flat_ ? 1.0 : -view.z) * pixel.y / projectionMatrix[1][1];
        vec3 lineColour = regionLine.w > 0.5 ? regionLine.rgb : colour.rgb * ${OUTLINE_SHADE.toFixed(2)};
        vec3 toEye = flat_ ? vec3(0.0,0.0,1.0) : normalize(-view.xyz);
        if (!entry) {
          vec3 slope=transpose(toFrac)*fieldSlope(f);
          vec3 normal=dot(slope,slope)<1e-12 ? -dir : outward*normalize(slope);
          facing=normalize(normalMatrix*normal);
          enclosed=surfaceOcclusion(f, origin + dir * t, normal, toFrac);
          // A wall turning away from the eye is denser, as glass is at its rim, so the shape reads while what stands inside it still shows.
          rim=pow(1.0-abs(dot(facing, toEye)), ${RIM_POWER.toFixed(1)});
          if (regionCrease > 0.0) ink = regionLineOpacity * surfaceCrease(f, normal, dir, toFrac, CREASE_STEP * regionStep, length(slope), pixelWorld, regionCrease);
        }

        float standing = groupOpacity * cellOpacity(f);
        float near_ = colour.a * standing;
        near_ += (1.0 - near_) * min(1.0, ${OCCLUSION_VEIL.toFixed(2)} * enclosed + ${RIM_VEIL.toFixed(2)} * rim) * regionFade * clamp(standing, 0.0, 1.0);
        // The outer surface (the cavity's wall) deeper than its colour, and deeper still where it is enclosed; a face
        // the cell box cuts a region at shows its inside, lighter, and the channels' solid cut open shows its own colour.
        vec3 shaded = entry ? mix(colour.rgb, vec3(1.0), regionInvert > 0.5 ? ${SECTION_LIGHTEN.toFixed(2)} : ${INNER_LIGHTEN.toFixed(2)})
                            : colour.rgb * ${OUTER_SHADE.toFixed(2)} * lambert(facing) * (1.0 - ${OCCLUSION_DARKEN.toFixed(2)} * enclosed);
        // A crease is inked over the wall, in the outline's own colour and opacity.
        shaded = mix(shaded, lineColour, ink);
        near_ = max(near_, ink * regionFade * clamp(standing, 0.0, 1.0));
        vec3 rgb = shaded;
        float alpha = near_;
        if (leaves) {
          vec3 g = o + d * back;
          vec3 backSlope = transpose(toFrac) * fieldSlope(g);
          vec3 backNormal = dot(backSlope, backSlope) < 1e-12 ? dir : -outward * normalize(backSlope);
          vec3 backFacing = normalize(normalMatrix * backNormal);
          float backStanding = groupOpacity * cellOpacity(g);
          float far_ = colour.a * backStanding;
          vec3 inner = mix(colour.rgb, vec3(1.0), ${INNER_LIGHTEN.toFixed(2)}) * lambert(backFacing);
          if (regionInvert > 0.5) {
            // Where the ray leaves the channels' solid it meets a tunnel's wall from behind: the thing to be seen, so it is shaded as a wall is.
            float backEnclosed = surfaceOcclusion(g, origin + dir * back, -backNormal, toFrac);
            float backRim = pow(1.0-abs(dot(backFacing, toEye)), ${RIM_POWER.toFixed(1)});
            inner = colour.rgb * ${OUTER_SHADE.toFixed(2)} * lambert(backFacing) * (1.0 - ${OCCLUSION_DARKEN.toFixed(2)} * backEnclosed);
            far_ += (1.0 - far_) * min(1.0, ${OCCLUSION_VEIL.toFixed(2)} * backEnclosed + ${RIM_VEIL.toFixed(2)} * backRim) * regionFade * clamp(backStanding, 0.0, 1.0);
          }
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

