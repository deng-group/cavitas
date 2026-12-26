import { useRuntime } from "../state/runtime";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { fit } from "../lib/spline";
import { frameIndex } from "../state/frame-list";
import { onPlayhead } from "../state/playhead";
import { frameToX, xToFrame, type Properties, type Quantity } from "../state/properties";
import { playheadOf } from "../sync/playhead";

/**
 * One series of a sequence's frames against where each frame stands, with a
 * marker riding the curve at the playhead.
 *
 * The marker is moved by the playhead feed (`onPlayhead`), written straight
 * to its transform, because the playhead moves sixty times a second and a
 * render per frame to move one dot is a render wasted. A hand on the curve
 * seeks as a hand on the rail does -- the nearest frame is taken, the picture
 * is drawn at the in-between under the hand, and letting go settles on the
 * nearest frame -- and in a split pane it is handed to the page, which seeks
 * every pane at once. Every colour is a chrome token, so the plot follows the
 * scene's background exactly as the panel does.
 *
 * `others` are further lines at the same places, each in a colour of its own.
 * `bars` draws the values from zero instead of a line. A plot whose points
 * belong to no frame (`still`) has neither marker nor hand.
 */
const HEIGHT = 168;
const MARGIN = { top: 10, right: 10, bottom: 30, left: 44 };
/** Past this many frames a knot is under a few pixels and is not drawn. */
const MOST_KNOTS = 120;

export function PropertyPlot({
  properties,
  values,
  quantity,
  relative,
  color = "var(--color-ink)",
  others = [],
  bars = false,
  still = false,
}: {
  properties: Properties;
  values: (number | null)[];
  quantity: Quantity;
  relative: boolean;
  color?: string;
  others?: readonly { color: string; values: (number | null)[] }[];
  bars?: boolean;
  still?: boolean;
}) {
  const runtime = useRuntime();
  const frameRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = frameRef.current;
    if (!element) return;
    setWidth(element.clientWidth);
    const observer = new ResizeObserver(() => setWidth(element.clientWidth));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const inner = { width: Math.max(1, width - MARGIN.left - MARGIN.right), height: HEIGHT - MARGIN.top - MARGIN.bottom };
  // A spline through more frames than the plot has pixels is a line nobody can
  // tell from the straight one, and a path of that many pieces is not free.
  const curved = properties.count <= inner.width;
  const curve = useMemo(() => fit(properties.xs, values, properties.slopes ?? undefined), [properties, values]);
  const edges = useMemo(() => (bars ? barEdges(properties.xs) : null), [bars, properties]);
  const x = useMemo(() => extent(edges?.flat() ?? properties.xs), [edges, properties]);
  const y = useMemo(() => {
    const drawn = [values, ...others.map((line) => line.values)].flat().filter((value): value is number => value !== null);
    const [low, high] = extent(bars ? [0, ...drawn] : drawn);
    const pad = (high - low) * 0.08 || Math.max(1e-6, Math.abs(high) * 0.05) || 1;
    return [bars && low === 0 ? 0 : low - pad, high + pad] as const;
  }, [values, others, bars]);
  const sx = (value: number) => MARGIN.left + ((value - x[0]) / (x[1] - x[0] || 1)) * inner.width;
  const sy = (value: number) => MARGIN.top + (1 - (value - y[0]) / (y[1] - y[0] || 1)) * inner.height;
  const path = width > 0 && !bars ? curve.path(sx, sy, curved) : "";
  const otherPaths = useMemo(() => others.map((line) => ({ color: line.color, curve: fit(properties.xs, line.values) })), [properties, others]);

  const svgRef = useRef<SVGSVGElement>(null);
  const guideRef = useRef<SVGLineElement>(null);
  const markerRef = useRef<SVGCircleElement>(null);
  const position = useRef(frameIndex(runtime));
  const place = useRef<(frame: number) => void>(() => {});
  place.current = (frame: number) => {
    position.current = frame;
    svgRef.current?.setAttribute("aria-valuenow", String(Math.round(frame) + 1));
    const along = frameToX(properties, frame);
    const value = curve.at(along, curved);
    guideRef.current?.setAttribute("transform", `translate(${sx(along)},0)`);
    const marker = markerRef.current;
    if (!marker) return;
    const shown = value === null ? "hidden" : "";
    if (marker.style.visibility !== shown) marker.style.visibility = shown;
    if (value !== null) marker.setAttribute("transform", `translate(${sx(along)},${sy(value)})`);
  };
  useLayoutEffect(() => place.current(position.current));
  useEffect(() => onPlayhead((frame) => place.current(frame), runtime), []);

  const hand = useRef(false);
  const frameAt = (event: ReactPointerEvent) => {
    const box = event.currentTarget.getBoundingClientRect();
    const along = x[0] + ((event.clientX - box.left - MARGIN.left) / inner.width) * (x[1] - x[0]);
    return xToFrame(properties, along);
  };
  const slider = still ? { role: "img" } : {
    role: "slider",
    tabIndex: 0,
    "aria-valuemin": 1,
    "aria-valuemax": properties.count,
  };
  const release = () => {
    if (!hand.current) return;
    hand.current = false;
    playheadOf(runtime).release();
  };

  const xTicks = ticks(x[0], x[1], Math.max(2, Math.floor(inner.width / 64)));
  const yTicks = ticks(y[0], y[1], 4);
  const title = `${relative ? "Δ" : ""}${quantity.symbol}${quantity.sub ?? ""}${quantity.unit ? ` (${quantity.unit})` : ""}`;
  return (
    <div ref={frameRef} className="w-full">
      {width > 0 && (
        <svg
          ref={svgRef}
          width={width}
          height={HEIGHT}
          {...slider}
          aria-label={`${title} against ${properties.xLabel ?? "frame"}${still ? "" : "; drag to choose a frame"}`}
          className={`property-plot block select-none outline-none ${still ? "cursor-auto" : "touch-none"}`}
          onPointerDown={(event) => {
            if (still) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            hand.current = true;
            playheadOf(runtime).hold();
            playheadOf(runtime).to(frameAt(event));
          }}
          onPointerMove={(event) => {
            if (hand.current) playheadOf(runtime).to(frameAt(event));
          }}
          onPointerUp={release}
          onPointerCancel={release}
          onLostPointerCapture={release}
        >
          <g className="font-mono text-[10px]" fill="var(--color-ink-faint)">
            {yTicks.map((tick) => (
              <g key={`y${tick}`}>
                <line x1={MARGIN.left} x2={MARGIN.left + inner.width} y1={sy(tick)} y2={sy(tick)} stroke="var(--color-line-soft)" />
                <text x={MARGIN.left - 6} y={sy(tick)} textAnchor="end" dominantBaseline="middle">{label(tick, yTicks)}</text>
              </g>
            ))}
            {xTicks.map((tick) => (
              <text key={`x${tick}`} x={sx(tick)} y={MARGIN.top + inner.height + 13} textAnchor="middle">{label(tick, xTicks)}</text>
            ))}
          </g>
          <rect x={MARGIN.left} y={MARGIN.top} width={inner.width} height={inner.height} fill="none" stroke="var(--color-line)" />
          <text x={MARGIN.left + inner.width / 2} y={HEIGHT - 3} textAnchor="middle" className="text-[11px]" fill="var(--color-ink-muted)">
            {properties.xLabel ?? (properties.placed ? "x" : "Frame")}
          </text>
          {!still && <line ref={guideRef} y1={MARGIN.top} y2={MARGIN.top + inner.height} stroke="var(--color-line-strong)" />}
          {edges?.map(([from, to], index) => {
            const value = values[index] ?? 0;
            return <rect key={index} x={sx(from)} y={sy(Math.max(0, value))} width={Math.max(0.5, sx(to) - sx(from) - 1)} height={Math.abs(sy(value) - sy(0))} fill={color} />;
          })}
          {otherPaths.map((line, index) => <path key={index} d={line.curve.path(sx, sy, curved)} fill="none" stroke={line.color} strokeWidth={1.5} strokeLinejoin="round" />)}
          <path d={path} fill="none" stroke={color} strokeWidth={1.5} strokeLinejoin="round" />
          {!bars && properties.count <= MOST_KNOTS &&
            values.map((value, frame) =>
              value === null ? null : <circle key={frame} cx={sx(properties.xs[frame])} cy={sy(value)} r={2} fill={color} />,
            )}
          {!still && <circle ref={markerRef} r={4.5} fill="var(--color-focus)" stroke="var(--color-raised)" strokeWidth={1.5} />}
          {/* Last, so a hand anywhere over the axes lands on the plot rather than on a mark. */}
          <rect x={0} y={0} width={width} height={HEIGHT} fill="transparent" />
        </svg>
      )}
    </div>
  );
}

/** From where to where each bar stands: halfway to its neighbours, an end bar as wide on both sides. */
function barEdges(xs: readonly number[]): [number, number][] {
  return xs.map((x, index) => {
    const before = index > 0 ? x - xs[index - 1] : xs.length > 1 ? xs[1] - x : 1;
    const after = index + 1 < xs.length ? xs[index + 1] - x : before;
    return [x - before / 2, x + after / 2];
  });
}

function extent(values: readonly number[]): readonly [number, number] {
  let low = Infinity;
  let high = -Infinity;
  for (const value of values) {
    if (value < low) low = value;
    if (value > high) high = value;
  }
  return Number.isFinite(low) ? [low, high] : [0, 1];
}

/** About `count` round values across `[low, high]`: steps of 1, 2 or 5 times a power of ten. */
function ticks(low: number, high: number, count: number): number[] {
  const span = high - low;
  if (!(span > 0)) return [low];
  const rough = span / count;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((factor) => factor * power).find((candidate) => candidate >= rough) ?? 10 * power;
  const first = Math.ceil(low / step) * step;
  const out: number[] = [];
  for (let tick = first; tick <= high + step * 1e-9; tick += step) out.push(Math.abs(tick) < step * 1e-9 ? 0 : tick);
  return out;
}

/** A tick's value with as many decimals as its neighbours' spacing needs. */
function label(tick: number, all: readonly number[]): string {
  const step = all.length > 1 ? Math.abs(all[1] - all[0]) : Math.abs(tick) || 1;
  return tick.toFixed(Math.max(0, Math.min(6, -Math.floor(Math.log10(step) + 1e-9))));
}
