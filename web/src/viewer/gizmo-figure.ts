import { BOX, CENTRE, HEAD_ON, HEAD_SHARE, REACH, type Arm } from "./gizmo";

/**
 * Where each arm of an orientation gizmo's triad is drawn, as numbers, and the
 * same numbers written straight onto a triad already in the page.
 *
 * `GizmoFace` renders the triad from `armFigure`. The corner gizmo turns with
 * every present of a played or turned scene, and redrawing it through React
 * each present cost the page a render and a restyle of the gizmo a frame
 * (`spec/rendering/md60.md`, "The gizmo without React"). At rest, while the
 * arms keep the same order and the same kinds (an arrow, or an end-on symbol
 * facing the same way), `paintTriad` writes the very values `armFigure` gives
 * React onto the existing elements, so the picture is the one React would draw.
 */

/** The radius of the ring an axis seen end on is drawn as, in `BOX` units. */
export const END_ON_RING = 5.5;

/** How an arm is lit: held or hovered (`near`), drawn heavy for a guest (`bold`), or stepped back (`other`). */
export interface ArmLook {
  near: boolean;
  bold: boolean;
  other: boolean;
}

/** An arm at rest: nothing under the pointer, nothing held. */
export const RESTING: ArmLook = { near: false, bold: false, other: false };

/** A line from (x1, y1) to (x2, y2), `width` wide. */
export interface Stroke {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  width: number;
}

/** Everything about one arm that its direction decides. */
export interface ArmFigure {
  /** Drawn as an arrow (true) or end on as a ring with a dot or a cross. */
  head: boolean;
  /** The arm group's opacity. */
  opacity: number;
  /** The pale halo under the shaft and the shaft itself; zero-length where `head` is false. */
  halo: Stroke;
  shaft: Stroke;
  /** The arrowhead's three corners, as an SVG points list. */
  points: string;
  /** End on: towards the eye (`out`, a dot) or away from it (`in`, a cross), and the cross's path. */
  facing: "out" | "in";
  cross: string;
  /** Where the arm's letter stands. */
  label: { x: number; y: number };
}

/**
 * Which way an end-on axis's letter stands from its symbol: away from where
 * the other two arms point, so it never sits on one of them.
 */
export function headOnLabel(arms: readonly Arm[], index: number): { x: number; y: number } {
  let x = 0;
  let y = 0;
  arms.forEach((arm, other) => {
    if (other === index) return;
    x += arm.unitX;
    y += arm.unitY;
  });
  const length = Math.hypot(x, y);
  return length > 1e-6 ? { x: -x / length, y: -y / length } : { x: 0.7071, y: 0.7071 };
}

/**
 * The figure of arm `index` of `arms` lit as `look` says.
 * Beside an end-on symbol an arm meets its ring: the colour starts on the ring itself and the pale halo stops short
 * of it, so it never paints a break across it (user, 2026-11-05). Returns every number the face draws the arm with.
 */
export function armFigure(arms: readonly Arm[], index: number, look: ArmLook): ArmFigure {
  const arm = arms[index];
  const head = arm.planar > HEAD_ON;
  const endOn = arms.some((each) => each.planar <= HEAD_ON);
  const start = endOn ? END_ON_RING : 0;
  const haloWidth = look.bold ? 6.5 : 4.25;
  const haloStart = endOn ? END_ON_RING + 1 + haloWidth / 2 : 0;
  const fullLength = look.bold ? 9 : 7;
  const length = Math.min(fullLength, HEAD_SHARE * REACH * arm.planar);
  const width = ((look.bold ? 5 : 3.5) * length) / fullLength;
  const tipX = arm.x - length * arm.unitX;
  const tipY = arm.y - length * arm.unitY;
  const sideX = width * -arm.unitY;
  const sideY = width * arm.unitX;
  const away = headOnLabel(arms, index);
  const depthOpacity = 0.62 + (0.38 * (arm.depth + 1)) / 2;
  return {
    head,
    opacity: look.bold ? 1 : look.other ? 0.3 : head ? depthOpacity : 1,
    halo: { x1: CENTRE + haloStart * arm.unitX, y1: CENTRE + haloStart * arm.unitY, x2: tipX, y2: tipY, width: haloWidth },
    shaft: { x1: CENTRE + start * arm.unitX, y1: CENTRE + start * arm.unitY, x2: tipX, y2: tipY, width: look.bold ? 4 : 2.5 },
    points: `${arm.x},${arm.y} ${tipX + sideX},${tipY + sideY} ${tipX - sideX},${tipY - sideY}`,
    facing: arm.depth >= 0 ? "out" : "in",
    cross: `M${arm.x - 2.8} ${arm.y - 2.8}L${arm.x + 2.8} ${arm.y + 2.8}M${arm.x - 2.8} ${arm.y + 2.8}L${arm.x + 2.8} ${arm.y - 2.8}`,
    label: { x: head ? arm.x + 9 * arm.unitX : arm.x + 13 * away.x, y: (head ? arm.y + 9 * arm.unitY : arm.y + 13 * away.y) + 4 },
  };
}

/** The arms' indices back to front, the order the face paints them in. */
export function paintOrder(arms: readonly Arm[]): number[] {
  return arms.map((_, index) => index).sort((left, right) => arms[left].depth - arms[right].depth);
}

/**
 * What decides the triad's elements rather than their numbers: the paint order and each arm's kind (`h` an arrow,
 * `o` or `i` end on, facing out or in). Two arm sets with one key are drawn by the same elements.
 */
export function triadKey(arms: readonly Arm[]): string {
  const kinds = arms.map((arm) => (arm.planar > HEAD_ON ? "h" : arm.depth >= 0 ? "o" : "i")).join("");
  return `${paintOrder(arms).join("")}${kinds}`;
}

/** The elements of one arm a resting turn writes to, found once a render. */
interface ArmParts {
  group: Element;
  halo: Element | null;
  shaft: Element | null;
  head: Element | null;
  ends: Element[];
  cross: Element | null;
  label: Element | null;
  controls: { element: Element; sign: number }[];
}

/** The elements of the arm group `group` (`[data-arm]`) and its keyboard targets (`[data-control]`). */
function partsOf(group: Element): ArmParts {
  return {
    group,
    halo: group.querySelector('[data-part="halo"]'),
    shaft: group.querySelector('[data-part="shaft"]'),
    head: group.querySelector('[data-part="head"]'),
    ends: [...group.querySelectorAll('[data-part="end"], [data-part="dot"]')],
    cross: group.querySelector('[data-part="cross"]'),
    label: group.querySelector('[data-part="label"]'),
    controls: [...group.querySelectorAll("[data-control]")].map((element) => ({ element, sign: Number(element.getAttribute("data-control")) })),
  };
}

/**
 * Writes resting figures onto one triad's elements, found once and kept until `forget`, each attribute written only
 * where its text changed (kept on this side, so no attribute is read back).
 * Usage: `const painter = triadPainter(); painter.paint(svg, arms)` each turn; `painter.forget()` after each render.
 */
export function triadPainter() {
  let parts: ArmParts[] | null = null;
  let written = new WeakMap<Element, Map<string, string>>();
  /** Set attribute `name` of `element` to `value`'s text (as React writes it) where it changed. */
  const set = (element: Element | null, name: string, value: number | string): void => {
    if (!element) return;
    const text = String(value);
    let own = written.get(element);
    if (!own) written.set(element, (own = new Map()));
    if (own.get(name) === text) return;
    own.set(name, text);
    element.setAttribute(name, text);
  };
  /** Write a stroke's ends onto a `line` element. */
  const stroke = (line: Element | null, { x1, y1, x2, y2 }: Stroke): void => {
    set(line, "x1", x1);
    set(line, "y1", y1);
    set(line, "x2", x2);
    set(line, "y2", y2);
  };
  /** Write arm `index`'s resting figure onto its parts. */
  const paintArm = (arm: ArmParts, arms: readonly Arm[], index: number): void => {
    const figure = armFigure(arms, index, RESTING);
    const { x, y } = arms[index];
    set(arm.group, "opacity", figure.opacity);
    if (figure.head) {
      stroke(arm.halo, figure.halo);
      stroke(arm.shaft, figure.shaft);
      set(arm.head, "points", figure.points);
    } else {
      for (const end of arm.ends) {
        set(end, "cx", x);
        set(end, "cy", y);
      }
      set(arm.cross, "d", figure.cross);
    }
    set(arm.label, "x", figure.label.x);
    set(arm.label, "y", figure.label.y);
    for (const { element, sign } of arm.controls) {
      set(element, "cx", sign > 0 ? x : BOX - x);
      set(element, "cy", sign > 0 ? y : BOX - y);
    }
  };
  return {
    /**
     * Write `arms`' resting figures onto the triad of `svg`, drawn by `GizmoFace` for arms of the same `triadKey`.
     * Returns false, writing nothing, where an arm group is missing; the caller then renders the face again.
     */
    paint(svg: SVGSVGElement, arms: readonly Arm[]): boolean {
      if (!parts || parts.some((arm) => !arm.group.isConnected)) {
        const groups = arms.map((_, index) => svg.querySelector(`[data-arm="${index}"]`));
        if (groups.some((group) => !group)) return false;
        parts = groups.map((group) => partsOf(group!));
      }
      parts.forEach((arm, index) => paintArm(arm, arms, index));
      return true;
    },
    /** Drop the elements found and the texts written: a render may have replaced or rewritten them. */
    forget(): void {
      parts = null;
      written = new WeakMap();
    },
  };
}

/** `triadPainter` once, for a caller that keeps nothing between turns (tests). */
export function paintTriad(svg: SVGSVGElement, arms: readonly Arm[]): boolean {
  return triadPainter().paint(svg, arms);
}
