/**
 * What covers a target (`measureCovering` in `viewer/covering.ts`, `spec/figure/covering.md`), on solids placed by
 * hand in camera space: a ball in front covers, one beside or behind does not, a ball whose centre stands behind the
 * target's but whose surface is nearer at the overlap covers, a stick and a triangle in front cover, and a margin
 * grows the target only towards objects that stand nearer.
 */
import { check } from "./harness";
import { measureCovering, type CoverCamera, type CoverObject } from "../src/viewer/covering";

const ORTHO: CoverCamera = { ortho: true, width: 200, height: 200, halfWidth: 5, halfHeight: 5 };
const PERSPECTIVE: CoverCamera = { ortho: false, width: 200, height: 200, halfWidth: 0.1, halfHeight: 0.1 };

const ball = (at: [number, number, number], radius: number, target = false): CoverObject => ({
  solid: { form: "ball", at, radius }, target, identity: { kind: "atom" },
});

for (const [named, camera, depth] of [["orthographic", ORTHO, -50], ["perspective", PERSPECTIVE, -50]] as const) {
  const objects = [
    ball([0, 0, depth], 0.5, true),
    ball([0, 0, depth + 3], 0.6),
    ball([2, 0, depth], 0.4),
    ball([0, 0, depth - 3], 0.4),
    ball([0.9, 0, depth - 0.2], 1.0),
    ball([1.6, 0, depth + 2], 0.4),
  ];
  const { targetPixels, covered } = measureCovering(objects, camera, 0);
  const which = covered.map((one) => one.index).sort();
  check(`${named}: the target has a footprint`, targetPixels > 100, String(targetPixels));
  check(`${named}: the ball in front and the large ball whose centre is behind cover; beside, behind and off to the side do not`,
    which.join() === "1,4", which.join());
  const front = covered.find((one) => one.index === 1)!;
  check(`${named}: the ball in front covers all of the target and is seen there`, front.pixels === targetPixels && front.frontPixels === targetPixels);
  check(`${named}: the large ball is hidden behind the one in front where it covers`, covered.find((one) => one.index === 4)!.frontPixels === 0);
  const grown = measureCovering(objects, camera, 25);
  check(`${named}: a margin reaches the ball off to the side, and only a nearer one`, grown.covered.map((one) => one.index).sort().join() === "1,4,5",
    grown.covered.map((one) => one.index).sort().join());
}

{
  const objects: CoverObject[] = [
    ball([0, 0, -50], 0.5, true),
    { solid: { form: "rod", from: [-3, 0, -48], to: [3, 0, -48], radius: 0.1 }, target: false, identity: { kind: "bond" } },
    { solid: { form: "rod", from: [-3, 0, -52], to: [3, 0, -52], radius: 0.1 }, target: false, identity: { kind: "bond" } },
    { solid: { form: "mesh", corners: Float64Array.from([-1, 0.2, -47, 1, 0.2, -47, 0, 2, -47]) }, target: false, identity: { kind: "shape" } },
  ];
  const { covered } = measureCovering(objects, ORTHO, 0);
  check("a stick in front covers and one behind does not; a triangle in front covers", covered.map((one) => one.index).sort().join() === "1,3",
    covered.map((one) => one.index).sort().join());
}

{
  const objects = [ball([0, 0, -50], 0.5, true), ball([0, 0, -49.9995], 0.5)];
  check("an object standing nearer by less than NEARER does not cover", measureCovering(objects, ORTHO, 0).covered.length === 0);
}
