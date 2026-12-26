/** A cavity coloured by size: one radius is one colour, and the ends of the scale are every scene's shown together. */

import { check } from "./harness";
import { SettingsSchema } from "../src/settings/schema";
import { SIZE_SCALES, legibleWindow, scaleColor } from "../src/lib/size-color";
import { contrastRatio } from "../src/lib/color";
import { cavityPaint, sizeRange } from "../src/features/cavity/paint";
import { cavityStyle } from "../src/features/cavity/marks";
import { cavityKey } from "./cavity-parts";
import type { CavityDocument, SceneDocument } from "../src/types";

const cavity = (label: string, radius: number): CavityDocument =>
  ({ index: 0, label, radius, color: "#5076b9" }) as unknown as CavityDocument;
const scene = {
  cavities: [cavity("A1", 3.0), cavity("B1", 2.0), cavity("C1", 1.0)],
  frames: { cavityTrack: { frames: [[{ radius: 3.5 }], [{ radius: 0.5 }]] } },
} as unknown as SceneDocument;

const bySize = SettingsSchema.parse({ cavityColorBy: "size" });
const byGroup = SettingsSchema.parse({});

check("colouring by group is the default", byGroup.cavityColorBy === "group");
check("a palette of categories has no scale to draw", cavityPaint(scene, byGroup).scale === null);
check(
  "the scale's ends are the scene's own radii over every tracked frame",
  JSON.stringify(sizeRange(scene, bySize)) === JSON.stringify([0.5, 3.5]),
);
check(
  "a pinned range replaces the scene's",
  JSON.stringify(sizeRange(scene, { ...bySize, cavitySizeRange: [1, 5] })) === JSON.stringify([1, 5]),
);
check("a scale starts and ends on its own stops", scaleColor("turbo", 0) === SIZE_SCALES.turbo[0]
  && scaleColor("turbo", 1) === SIZE_SCALES.turbo.at(-1));
check(
  "a radius past the ends takes the end's colour",
  cavityStyle(cavity("X1", 9), scene, bySize, undefined).color
    === scaleColor("viridis", legibleWindow("viridis", bySize.background)[1]),
);

const colours = scene.cavities.map((one) => cavityStyle(one, scene, bySize, undefined).color);
check("three radii are three colours", new Set(colours).size === 3);
check(
  "one radius is one colour whatever the cavity is called",
  cavityStyle(cavity("Z9", 2.0), scene, bySize, undefined).color === colours[1],
);
check("by group the palette colour stands", cavityStyle(scene.cavities[0], scene, byGroup, undefined).color === "#5076b9");
check(
  "a colour chosen for one cavity overrides the scale",
  cavityStyle(scene.cavities[0], scene, bySize, { color: "#123456" }).color === "#123456",
);
check(
  "switching the scheme rebuilds the marker",
  cavityKey(scene.cavities[0], scene, bySize, undefined, "")
    !== cavityKey(scene.cavities[0], scene, byGroup, undefined, ""),
);
check(
  "every input of the colours is in the paint's key",
  cavityPaint(scene, bySize).key !== cavityPaint(scene, { ...bySize, cavityColorScale: "turbo" }).key
    && cavityPaint(scene, bySize).key !== cavityPaint(scene, { ...bySize, cavitySizeRange: [1, 2] }).key,
);

const shownWith = { cavityRadii: [0.2, 6] };
const linked = { ...scene, shownWith } as SceneDocument;
const other = { cavities: [cavity("Q1", 3)], shownWith } as unknown as SceneDocument;
check(
  "a scene shown with others takes the span over all of them",
  JSON.stringify(sizeRange(linked, bySize)) === JSON.stringify([0.2, 6]),
);
check(
  "one radius is one colour in every scene shown together",
  cavityStyle(cavity("A1", 3), linked, bySize, undefined).color
    === cavityStyle(cavity("Q1", 3), other, bySize, undefined).color,
);
check("the legend says its ends are shared", cavityPaint(linked, bySize).scale?.linked === true);

const crowded = {
  cavities: [cavity("A1", 5.3), cavity("B1", 5.0), cavity("C1", 1.9), cavity("D1", 1.6), cavity("E1", 1.5), cavity("F1", 6.0)],
} as unknown as SceneDocument;
const at = (spacing: "linear" | "log" | "rank", radius: number) =>
  cavityPaint(crowded, { ...bySize, cavitySizeSpacing: spacing }).scale!.position(radius);
const gap = (spacing: "linear" | "log" | "rank", one: number, other: number) => at(spacing, other) - at(spacing, one);
check("linear is the default spacing", bySize.cavitySizeSpacing === "linear");
check("log spreads small radii and gathers large ones", gap("log", 1.6, 1.9) > gap("linear", 1.6, 1.9)
  && gap("log", 5.0, 5.3) < gap("linear", 5.0, 5.3));
check("rank gives each distinct radius one equal step", Math.abs(gap("rank", 5.0, 5.3) - 0.2) < 1e-12
  && Math.abs(gap("rank", 1.5, 1.6) - 0.2) < 1e-12);
check("every spacing keeps the ends at the ends", (["linear", "log", "rank"] as const).every(
  (spacing) => at(spacing, 1.5) === 0 && at(spacing, 6.0) === 1));
check("radii that read the same in the panel are one rank", at("rank", 5.0) === at("rank", 5.001));
check("a radius between two ranks stands between them", Math.abs(at("rank", 5.15) - 0.7) < 1e-9);
check("changing the spacing redraws the markers",
  cavityPaint(crowded, bySize).key !== cavityPaint(crowded, { ...bySize, cavitySizeSpacing: "rank" }).key);
check(
  "rank reads against every framework shown together",
  at("rank", 5.0) !== cavityPaint({ ...crowded, shownWith: { cavityRadii: [5.1, 5.2] } } as SceneDocument,
    { ...bySize, cavitySizeSpacing: "rank" }).scale!.position(5.0),
);

const white = "#ffffff";
const dark = "#101012";
const [gradientOnWhite, gradientOnDark, rainbowOnWhite, rainbowOnDark] = [
  legibleWindow("viridis", white), legibleWindow("viridis", dark),
  legibleWindow("turbo", white), legibleWindow("turbo", dark),
];
check("the gradient keeps its dark end over white and gives up its pale one",
  gradientOnWhite[0] === 0 && gradientOnWhite[1] < 1);
check("the gradient keeps its light end over a dark scene and gives up its dark one",
  gradientOnDark[0] > 0 && gradientOnDark[1] === 1);
check("the rainbow's ends are dark, so over white it keeps all of itself", rainbowOnWhite[0] === 0 && rainbowOnWhite[1] === 1);
check("the rainbow gives up both dark ends over a dark scene", rainbowOnDark[0] > 0 && rainbowOnDark[1] < 1);
check("an end that was trimmed short of the cap stands out at 3:1",
  [["turbo", rainbowOnDark[0]], ["turbo", rainbowOnDark[1]]].every(
    ([scale, at]) => contrastRatio(scaleColor(scale as "turbo", at as number), dark) >= 3));
check("no end gives up more than a quarter of the scale",
  [gradientOnWhite, gradientOnDark, rainbowOnWhite, rainbowOnDark, legibleWindow("viridis", "#808080")]
    .every(([from, to]) => from <= 0.25 && to >= 0.75));
check("a background that is not a colour trims nothing", JSON.stringify(legibleWindow("viridis", "none")) === "[0,1]");

const onWhite = SettingsSchema.parse({ cavityColorBy: "size", background: white });
check("the smallest and largest radius take the window's ends",
  cavityStyle(crowded.cavities[5], crowded, onWhite, undefined).color === scaleColor("viridis", gradientOnWhite[1])
  && cavityStyle(crowded.cavities[4], crowded, onWhite, undefined).color === scaleColor("viridis", gradientOnWhite[0]));
check("a range set by hand replaces the automatic one",
  cavityStyle(crowded.cavities[5], crowded, { ...onWhite, cavityColorRange: [0.2, 0.4] }, undefined).color
    === scaleColor("viridis", 0.4));
check("a new background redraws the markers",
  cavityPaint(crowded, onWhite).key !== cavityPaint(crowded, { ...onWhite, background: dark }).key);

const plasmaOnWhite = legibleWindow("plasma", white);
check("plasma keeps its deep blue over white and gives up its pale yellow, ending on orange",
  plasmaOnWhite[0] === 0 && plasmaOnWhite[1] < 1 && contrastRatio(scaleColor("plasma", plasmaOnWhite[1]), white) >= 2);
check("plasma's two ends over white stand far apart from each other",
  contrastRatio(scaleColor("plasma", plasmaOnWhite[0]), scaleColor("plasma", plasmaOnWhite[1])) >= 4);
