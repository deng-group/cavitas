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
}: {
  properties: Properties;
  values: (number | null)[];
  quantity: Quantity;
  relative: boolean;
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
  const x = useMemo(() => extent(properties.xs), [properties]);
  const y = useMemo(() => {
    const [low, high] = extent(values.filter((value): value is number => value !== null));
    const pad = (high - low) * 0.08 || Math.max(1e-6, Math.abs(high) * 0.05) || 1;
    return [low - pad, high + pad] as const;
  }, [values]);
  const sx = (value: number) => MARGIN.left + ((value - x[0]) / (x[1] - x[0] || 1)) * inner.width;
  const sy = (value: number) => MARGIN.top + (1 - (value - y[0]) / (y[1] - y[0] || 1)) * inner.height;
  const path = width > 0 ? curve.path(sx, sy, curved) : "";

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
    const shown = value === null ? "hidden" : "visible";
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
  const release = () => {
    if (!hand.current) return;
    hand.current = false;
    playheadOf(runtime).release();
  };

  const xTicks = ticks(x[0], x[1], Math.max(2, Math.floor(inner.width / 64)));
  const yTicks = ticks(y[0], y[1], 4);
  const title = `${relative ? "Δ" : ""}${quantity.symbol}${quantity.sub ?? ""} (${quantity.unit})`;
  return (
    <div ref={frameRef} className="w-full">
      {width > 0 && (
        <svg
          ref={svgRef}
          width={width}
          height={HEIGHT}
          role="slider"
          tabIndex={0}
          aria-label={`${title} against ${properties.xLabel ?? "frame"}; drag to choose a frame`}
          aria-valuemin={1}
          aria-valuemax={properties.count}
          className="property-plot block touch-none select-none outline-none"
          onPointerDown={(event) => {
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
          <line ref={guideRef} y1={MARGIN.top} y2={MARGIN.top + inner.height} stroke="var(--color-line-strong)" />
          <path d={path} fill="none" stroke="var(--color-ink)" strokeWidth={1.5} strokeLinejoin="round" />
          {properties.count <= MOST_KNOTS &&
            values.map((value, frame) =>
              value === null ? null : <circle key={frame} cx={sx(properties.xs[frame])} cy={sy(value)} r={2} fill="var(--color-ink)" />,
            )}
          <circle ref={markerRef} r={4.5} fill="var(--color-focus)" stroke="var(--color-raised)" strokeWidth={1.5} />
          {/* Last, so a hand anywhere over the axes lands on the plot rather than on a mark. */}
          <rect x={0} y={0} width={width} height={HEIGHT} fill="transparent" />
        </svg>
      )}
    </div>
  );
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
