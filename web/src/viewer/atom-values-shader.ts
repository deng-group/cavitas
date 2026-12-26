/**
 * What a layer's values do to one atom, worked out where a vertex reads its row (`viewer/atom-values.ts` holds what is read). A material takes this only when it is compiled with `ATOM_VALUES`, so a scene with no channel runs the shaders it always ran.
 *
 * Each target takes the channel of the frame before the playhead and the one after it. Drawn alike, the value moves between the two; drawn differently, what is drawn does; and where only one frame has the site, its effect fades in or out.
 */
import { AFTER, BEFORE, NO_VALUE, STRIP } from "../engine/layers/atom-paint";
import { PLANE_WIDTH } from "./atom-values";

/** `ATOM_VALUES` of a group's own pass, and of the second pass that blends the atoms its channels let show through. */
export const SOLID_PASS = 1, SEE_THROUGH_PASS = 2;

export const ATOM_LOOK = /* glsl */ `
#ifdef ATOM_VALUES
uniform highp usampler2DArray atomCodes;
uniform highp sampler2D valueEntries;
uniform highp sampler2D valueStrips;
uniform int valueCount;
uniform float valuePhase;
uniform float seeThroughGroup;

struct AtomLook { vec3 color; float colored; float size; float alpha; bool owned; bool recolored; };

/** What an entry draws at a place on its range: a colour, or one number. */
vec3 valueShown(int entry, float place) {
  float target = texelFetch(valueEntries, ivec2(0, entry), 0).y;
  if (target > 2.5) return vec3(place >= 0.0 ? 1.0 : 0.0);
  vec4 shown = texelFetch(valueEntries, ivec2(2, entry), 0);
  float along = clamp(place, 0.0, 1.0);
  if (target > 0.5) return vec3(shown.x + along * shown.y);
  along = (shown.y + along * shown.z) * ${STRIP - 1}.0;
  int strip = int(shown.x + 0.5);
  if (texelFetch(valueEntries, ivec2(1, entry), 0).w > 0.5) return texelFetch(valueStrips, ivec2(int(along + 0.5), strip), 0).rgb;
  int low = min(int(along), ${STRIP - 2});
  return mix(texelFetch(valueStrips, ivec2(low, strip), 0).rgb, texelFetch(valueStrips, ivec2(low + 1, strip), 0).rgb, along - float(low));
}

/** Two places of one range mixed as their values are, which on a logarithmic range is not as their places are. */
float valueBetween(float a, float b, float logarithm) {
  float apart = b - a;
  if (logarithm == 0.0) return a + valuePhase * apart;
  return apart > 0.0 ? b + log(valuePhase + (1.0 - valuePhase) * exp(-logarithm * apart)) / logarithm
    : a + log(1.0 - valuePhase + valuePhase * exp(logarithm * apart)) / logarithm;
}

/** A target's effect and how much of it there is; none where neither frame has the site. */
vec4 valueEffect(int before, float from, int after, float to) {
  if (before < 0 && after < 0) return vec4(1.0, 1.0, 1.0, 0.0);
  if (after < 0) return vec4(valueShown(before, from), 1.0 - valuePhase);
  if (before < 0) return vec4(valueShown(after, to), valuePhase);
  if (before == after) return vec4(valueShown(before, from), 1.0);
  if (texelFetch(valueEntries, ivec2(0, before), 0).w == texelFetch(valueEntries, ivec2(0, after), 0).w)
    return vec4(valueShown(before, valueBetween(from, to, texelFetch(valueEntries, ivec2(1, before), 0).z)), 1.0);
  return vec4(mix(valueShown(before, from), valueShown(after, to), valuePhase), 1.0);
}

AtomLook lookOf(float index) {
  int site = int(index + 0.5);
  int before[4] = int[4](-1, -1, -1, -1);
  int after[4] = int[4](-1, -1, -1, -1);
  float from[4];
  float to[4];
  bool owned = false;
  for (int entry = 0; entry < valueCount; entry++) {
    vec4 head = texelFetch(valueEntries, ivec2(0, entry), 0);
    uint code = texelFetch(atomCodes, ivec3(site % ${PLANE_WIDTH}, site / ${PLANE_WIDTH}, int(head.x + 0.5)), 0).r;
    if (code == ${NO_VALUE}u) continue;
    owned = true;
    vec4 how = texelFetch(valueEntries, ivec2(1, entry), 0);
    float place = how.x + how.y * float(code);
    int target = int(head.y + 0.5);
    int side = int(head.z + 0.5);
    if ((side & ${BEFORE}) != 0) { before[target] = entry; from[target] = place; }
    if ((side & ${AFTER}) != 0) { after[target] = entry; to[target] = place; }
  }
  vec4 color = valueEffect(before[0], from[0], after[0], to[0]);
  float effect[4];
  for (int target = 1; target < 4; target++) {
    vec4 one = valueEffect(before[target], from[target], after[target], to[target]);
    effect[target] = 1.0 + one.w * (one.x - 1.0);
  }
  return AtomLook(color.rgb, color.w, effect[1], effect[2] * effect[3], owned, before[0] >= 0 || after[0] >= 0);
}

/** An opacity in the pass that draws it: an atom a channel owns and light passes through is blended apart from the solid ones, and is nothing in their pass, so it hides nothing. */
float shownAlpha(float alpha, bool owned) {
  bool seeThrough = owned && (alpha < 1.0 || seeThroughGroup > 0.5);
  return seeThrough == (ATOM_VALUES == ${SEE_THROUGH_PASS}) ? alpha : 0.0;
}
#endif
`;
