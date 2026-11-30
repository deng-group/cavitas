import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { armsFor } from "../src/viewer/gizmo";
import { ringsFor, type Arm } from "../src/viewer/gizmo";
import { GizmoFace } from "../src/viewer/GizmoFace";
import { paintTriad, triadKey, triadPainter } from "../src/viewer/gizmo-figure";

/** A parsed element of static markup: enough of the DOM for `paintTriad` (attributes, selectors by attribute). */
class Node {
  attributes = new Map<string, string>();
  children: Node[] = [];
  constructor(readonly tag: string) {}
  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }
  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }
  /** Every element under this one, depth first. */
  all(): Node[] {
    return this.children.flatMap((child) => [child, ...child.all()]);
  }
  querySelectorAll(selector: string): Node[] {
    const tests = selector.split(",").map((one) => one.trim().match(/^\[([\w-]+)(?:="([^"]*)")?\]$/)!);
    return this.all().filter((node) => tests.some(([, name, value]) => node.attributes.has(name) && (value === undefined || node.attributes.get(name) === value)));
  }
  querySelector(selector: string): Node | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

/** The element tree of React's static markup (well formed, attributes double quoted). */
function parse(markup: string): Node {
  const root = new Node("root");
  const stack = [root];
  for (const [, close, tag, body, self] of markup.matchAll(/<(\/?)([\w-]+)([^>]*?)(\/?)>/g)) {
    if (close) {
      stack.pop();
      continue;
    }
    const node = new Node(tag);
    for (const [, name, value] of body.matchAll(/([\w-:]+)="([^"]*)"/g)) node.setAttribute(name, value.replace(/&amp;/g, "&"));
    stack[stack.length - 1].children.push(node);
    if (!self) stack.push(node);
  }
  return root;
}

/** The corner gizmo's face for `arms`, at rest, with keyboard targets as `Axes` lays them, parsed. */
function faceOf(arms: Arm[]): Node {
  const controls = (_: number, arm: Arm) =>
    [1, -1].map((sign) => createElement("circle", { key: sign, "data-control": sign, cx: sign > 0 ? arm.x : 112 - arm.x, cy: sign > 0 ? arm.y : 112 - arm.y, r: 11 }));
  return parse(renderToStaticMarkup(createElement(GizmoFace, { arms, rings: ringsFor(arms), lit: () => false, reached: false, readout: null,
    hitRef: { current: null }, cursor: "move", label: "axes", armControls: controls })));
}

/** Every attribute of every element inside the arm groups, in document order. */
const armAttributes = (face: Node) => face.querySelectorAll("[data-arm]").flatMap((group) => [group, ...group.all()]).map((node) => [node.tag, [...node.attributes]]);

const view = (degrees: number, tilt = 20): number[] => {
  const a = (degrees * Math.PI) / 360;
  const b = (tilt * Math.PI) / 360;
  // A turn about y then a tilt about x, as a quaternion at view[4..8].
  const q = [Math.sin(b) * Math.cos(a), Math.cos(b) * Math.sin(a), -Math.sin(b) * Math.sin(a), Math.cos(b) * Math.cos(a)];
  return [0, 0, 0, 0, ...q];
};
const world: [number, number, number][] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

describe("gizmo triad painted without React", () => {
  it("writes exactly what a render of the new arms draws", () => {
    const before = armsFor(view(30), world);
    const after = armsFor(view(30.6), world);
    expect(triadKey(after)).toBe(triadKey(before));
    const painted = faceOf(before);
    expect(paintTriad(painted as unknown as SVGSVGElement, after)).toBe(true);
    expect(armAttributes(painted)).toEqual(armAttributes(faceOf(after)));
  });

  it("paints an end-on arm the same way", () => {
    const before = armsFor(view(0, 89.5), world);
    const after = armsFor(view(0.4, 89.5), world);
    expect(triadKey(before)).toMatch(/[oi]/);
    expect(triadKey(after)).toBe(triadKey(before));
    const painted = faceOf(before);
    paintTriad(painted as unknown as SVGSVGElement, after);
    expect(armAttributes(painted)).toEqual(armAttributes(faceOf(after)));
  });

  it("changes key where the paint order or an arm's kind changes", () => {
    const keys = new Set<string>();
    for (let degrees = 0; degrees < 360; degrees += 5) keys.add(triadKey(armsFor(view(degrees), world)));
    expect(keys.size).toBeGreaterThan(1);
    expect(triadKey(armsFor(view(0, 89.5), world))).not.toBe(triadKey(armsFor(view(0, 0), world)));
  });

  it("keeps its elements across turns and writes only what changed", () => {
    const painted = faceOf(armsFor(view(40), world)) as Node & { isConnected?: boolean };
    for (const node of painted.all()) (node as unknown as { isConnected: boolean }).isConnected = true;
    const painter = triadPainter();
    for (const degrees of [40.5, 41, 41.5]) painter.paint(painted as unknown as SVGSVGElement, armsFor(view(degrees), world));
    expect(armAttributes(painted)).toEqual(armAttributes(faceOf(armsFor(view(41.5), world))));
  });

  it("refuses a triad whose groups are missing", () => {
    expect(paintTriad(new Node("svg") as unknown as SVGSVGElement, armsFor(view(10), world))).toBe(false);
  });
});
