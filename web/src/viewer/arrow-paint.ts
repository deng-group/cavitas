import type { ArrowMark, ArrowStyle } from "./arrows";

/**
 * Motion arrows inked onto a captured picture, in its own pixels.
 *
 * Every mark is drawn over a halo in the picture's ground colour, so it reads
 * across whichever atom it crosses. A stretch `planArrows` found behind atoms
 * in front is drawn as the shape's outline alone; the rest is drawn solid.
 */

/** The stroke a mark is built from at size 1, in CSS pixels. */
const STROKE = 3;
const HALO = 1.6;

interface Shape {
  path: Path2D;
  /** Whether the shape is a line to stroke rather than an area to fill. */
  line: boolean;
}

/** Half the height of a flat arrow at `size`, head and halo included, in CSS pixels: the widest barb is the dart's. */
export function arrowReach(size: number): number {
  return (1.9 * STROKE + HALO) * size;
}

/** What a mark covers either side of its line, halo included, CSS pixels: along the shaft, and at the barbs. */
export function arrowEnvelope(size: number): { shaft: number; barb: number } {
  return { shaft: (0.5 * STROKE + HALO) * size, barb: arrowReach(size) };
}

/** A head is never wider, barb to barb, than this share of the arrow's length: a short arrow is not a triangle. */
const WIDEST = 0.7;

/** A style's outline along the x axis, tail at 0, head at `length`, in picture pixels. */
const SHAPES: Record<ArrowStyle, (length: number, width: number, taper: [number, number]) => Shape> = {
  solid: (length, width, [tail, head]) => {
    const tip = Math.min(3.4 * width * head, 0.6 * length);
    const barb = Math.min(1.75 * width * head, (WIDEST / 2) * length);
    return {
      line: false,
      path: polygon([
        [0, -width * tail * 0.5], [length - tip, -width * head * 0.5], [length - tip, -barb],
        [length, 0], [length - tip, barb], [length - tip, width * head * 0.5], [0, width * tail * 0.5],
      ]),
    };
  },
  dart: (length, width, [tail, head]) => {
    const tip = Math.min(3.8 * width * head, 0.65 * length);
    const barb = Math.min(1.9 * width * head, (WIDEST / 2) * length);
    const notch = length - 0.62 * tip;
    return {
      line: false,
      path: polygon([
        [0, -width * tail * 0.32], [notch, -width * head * 0.45], [length - tip, -barb],
        [length, 0], [length - tip, barb], [notch, width * head * 0.45], [0, width * tail * 0.32],
      ]),
    };
  },
  line: (length, width, [, head]) => {
    const tip = Math.min(3 * width * head, 0.5 * length);
    const path = new Path2D();
    path.moveTo(0, 0);
    path.lineTo(length - width * 0.4, 0);
    path.moveTo(length - tip, -tip * 0.62);
    path.lineTo(length, 0);
    path.lineTo(length - tip, tip * 0.62);
    return { line: true, path };
  },
};

/** Ink every mark onto `painter`, whose canvas holds `pixels` picture pixels per CSS pixel. */
export function paintArrows(
  painter: CanvasRenderingContext2D,
  marks: readonly ArrowMark[],
  { pixels, ink, ground }: { pixels: number; ink: string; ground: string },
): void {
  for (const mark of marks) {
    painter.save();
    painter.lineJoin = "round";
    painter.lineCap = "round";
    const color = mark.color ?? ink;
    if (mark.kind === "arrow") arrow(painter, mark, color, ground, pixels);
    else endOn(painter, mark, color, ground, pixels);
    painter.restore();
  }
}

function arrow(painter: CanvasRenderingContext2D, mark: ArrowMark, color: string, ground: string, pixels: number): void {
  const [x0, y0] = [mark.tail[0] * pixels, mark.tail[1] * pixels];
  const length = Math.hypot(mark.head[0] - mark.tail[0], mark.head[1] - mark.tail[1]) * pixels;
  if (length < 1) return;
  const size = mark.spec.size * pixels;
  painter.translate(x0, y0);
  painter.rotate(Math.atan2(mark.head[1] - mark.tail[1], mark.head[0] - mark.tail[0]));
  const shape = SHAPES[mark.spec.style](length, STROKE * size * (mark.spec.style === "line" ? 0.7 : 1), mark.taper);
  const stroke = STROKE * size * 0.7;
  const reach = 6 * STROKE * size;

  const seen = complement(mark.hidden).map(([a, b]) => band(a, b, length, reach));
  painter.save();
  clipTo(painter, seen);
  ink(painter, shape, color, ground, stroke, HALO * size, false);
  painter.restore();

  if (!mark.hidden.length) return;
  painter.save();
  clipTo(painter, mark.hidden.map(([a, b]) => band(a, b, length, reach)));
  ink(painter, shape, color, ground, stroke, HALO * size, true);
  painter.restore();
}

function endOn(painter: CanvasRenderingContext2D, mark: ArrowMark, color: string, ground: string, pixels: number): void {
  const hollow = mark.hidden.length > 0;
  const [x, y] = [mark.tail[0] * pixels, mark.tail[1] * pixels];
  const size = mark.spec.size * pixels;
  const radius = mark.ring * pixels;
  const stroke = STROKE * size * 0.7;
  const ring = new Path2D();
  ring.arc(x, y, radius, 0, 2 * Math.PI);
  painter.strokeStyle = color;
  painter.fillStyle = color;
  painter.lineWidth = stroke;
  if (!mark.bordered) {
    if (hollow) painter.setLineDash([2.2 * stroke, 1.6 * stroke]);
    painter.strokeStyle = ground;
    painter.lineWidth = stroke + 2 * HALO * size;
    painter.stroke(ring);
    painter.strokeStyle = color;
    painter.lineWidth = stroke;
    painter.stroke(ring);
    painter.setLineDash([]);
  }
  // The dot and the cross carry a halo in the ground colour too, so they read on the atom they sit on.
  const halo = HALO * size;
  const middle = new Path2D();
  if (mark.kind === "toward") {
    const dot = Math.max(0.2 * radius, 0.9 * stroke);
    const around = new Path2D();
    around.arc(x, y, dot + halo, 0, 2 * Math.PI);
    painter.fillStyle = ground;
    painter.fill(around);
    painter.fillStyle = color;
    middle.arc(x, y, dot, 0, 2 * Math.PI);
    if (hollow) painter.stroke(middle);
    else painter.fill(middle);
    return;
  }
  const arm = 0.36 * radius;
  middle.moveTo(x - arm, y - arm);
  middle.lineTo(x + arm, y + arm);
  middle.moveTo(x + arm, y - arm);
  middle.lineTo(x - arm, y + arm);
  painter.lineCap = "round";
  painter.strokeStyle = ground;
  painter.lineWidth = 0.85 * stroke + 2 * halo;
  painter.stroke(middle);
  painter.strokeStyle = color;
  painter.lineWidth = 0.85 * stroke;
  painter.stroke(middle);
  painter.lineCap = "butt";
}

function ink(
  painter: CanvasRenderingContext2D,
  shape: Shape,
  color: string,
  ground: string,
  stroke: number,
  halo: number,
  hollow: boolean,
): void {
  const width = shape.line ? stroke : hollow ? Math.max(1, stroke * 0.55) : 0;
  if (hollow && shape.line) painter.setLineDash([2.4 * stroke, 1.8 * stroke]);
  painter.strokeStyle = ground;
  painter.lineWidth = width + 2 * halo;
  painter.stroke(shape.path);
  if (!hollow) {
    painter.fillStyle = ground;
    if (!shape.line) painter.fill(shape.path);
  }
  painter.strokeStyle = color;
  painter.fillStyle = color;
  if (shape.line || hollow) {
    painter.lineWidth = width;
    painter.stroke(shape.path);
  } else {
    painter.fill(shape.path);
  }
}

function polygon(points: [number, number][]): Path2D {
  const path = new Path2D();
  points.forEach(([x, y], index) => (index ? path.lineTo(x, y) : path.moveTo(x, y)));
  path.closePath();
  return path;
}

/** The stretch from `a` to `b` of an arrow `length` long, across its whole width; the ends run on past the tips. */
function band(a: number, b: number, length: number, reach: number): Path2D {
  const path = new Path2D();
  const start = a <= 0 ? -reach : a * length;
  const end = b >= 1 ? length + reach : b * length;
  path.rect(start, -reach, end - start, 2 * reach);
  return path;
}

function clipTo(painter: CanvasRenderingContext2D, bands: Path2D[]): void {
  const region = new Path2D();
  for (const piece of bands) region.addPath(piece);
  painter.clip(region);
}

function complement(hidden: readonly [number, number][]): [number, number][] {
  const seen: [number, number][] = [];
  let from = 0;
  for (const [a, b] of hidden) {
    if (a > from) seen.push([from, a]);
    from = Math.max(from, b);
  }
  if (from < 1) seen.push([from, 1]);
  return seen;
}
