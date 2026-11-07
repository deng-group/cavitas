import { useLayoutEffect, useMemo, useRef } from "react";
import { useRuntime, type Runtime } from "../state/runtime";
import { useScene } from "../state/store";
import { pickedPoints, usePicked, type PickedAtom } from "../state/picked";
import { usePlayback } from "../state/playback";
import { onPlayhead } from "../state/playhead";
import { formatMeasurement, measure } from "../lib/measure";
import { drawStyleFor } from "../lib/draw-style";
import { subscribeView, useViewerHandle } from "./handle";
import { atomRadius } from "./drawn";
import { outlineColor } from "./outline";
import { sitesOf } from "../document/sites";

/** The most rings drawn; a Find that matched thousands is a list, not a picture. */
export const MAX_RINGS = 200;

/**
 * Call `laid` once after anything that moves a picked atom on screen: the
 * camera, the playhead between frames or onto one, a guest's pose, the
 * selection itself. Calls in one task come out as one, after the draw.
 * `laid` is handed the playhead in frames when it was last heard between two.
 */
export function watchPicked(runtime: Runtime, laid: (position: number | undefined) => void): () => void {
  let position: number | undefined;
  let due = false;
  let live = true;
  const later = () => {
    if (due) return;
    due = true;
    queueMicrotask(() => {
      due = false;
      if (live) laid(position);
    });
  };
  const stops = [
    subscribeView(later, runtime),
    onPlayhead((at) => {
      position = at;
      later();
    }, runtime),
    usePlayback.of(runtime).subscribe((state, before) => {
      if (state.index === before.index) return;
      position = state.index;
      later();
    }),
    useScene.of(runtime).subscribe((state, before) => {
      if (state.poses !== before.poses || state.document !== before.document) later();
    }),
    usePicked.of(runtime).subscribe(later),
  ];
  laid(position);
  return () => {
    live = false;
    for (const stop of stops) stop();
  };
}

/**
 * The Selection tab's marks over the scene: a numbered ring on each picked
 * atom and, for two to four, dashed lines between them and what they measure.
 *
 * SVG over the canvas rather than geometry in it, because a selection is a
 * handful of atoms and changes under the hand: the rings are moved by writing
 * their attributes after each draw (`watchPicked`), and React only renders
 * when the selection itself changes. They are in the background's outline
 * colour with a halo of the background, as the panel's style keeps colour for
 * cavities. They are never in an exported picture: `capturePng` draws only the
 * canvas and the axes.
 */
export function PickMarks() {
  const runtime = useRuntime();
  const handle = useViewerHandle();
  const atoms = usePicked((state) => state.atoms);
  const shown = useScene((state) => state.tab === "selection" && state.settings.panelOpen);
  const settings = useScene((state) => state.settings);
  const document = useScene((state) => state.document);
  const svgRef = useRef<SVGSVGElement>(null);

  const drawn = useMemo(() => (shown && handle ? atoms.slice(0, MAX_RINGS) : []), [shown, handle, atoms]);
  const joined = drawn.length >= 2 && drawn.length <= 4;

  useLayoutEffect(() => {
    const svg = svgRef.current;
    if (!svg || !handle || !drawn.length) return;
    const guests = new Set(document.guestIndices);
    const radii = drawn.map((atom: PickedAtom) => {
      const style = drawStyleFor(settings, document, { guest: guests.has(atom.site) });
      return atomRadius(sitesOf(document).symbol(atom.site), style.radii, style.scale, style.stick);
    });
    const rings = [...svg.querySelectorAll<SVGGElement>("[data-ring]")];
    const lines = [...svg.querySelectorAll<SVGLineElement>("[data-join]")];
    const label = svg.querySelector<SVGTextElement>("[data-value]");
    return watchPicked(runtime, (position) => {
      const viewer = handle.viewer;
      const points = pickedPoints(drawn, runtime, position);
      const screen = points.map((point) => viewer.project(point));
      const perPixel = viewer.perPixel();
      rings.forEach((ring, index) => {
        const { x, y } = screen[index];
        const r = Math.max(7, radii[index] / perPixel + 3);
        ring.setAttribute("transform", `translate(${x.toFixed(1)} ${y.toFixed(1)})`);
        for (const circle of ring.querySelectorAll("circle")) circle.setAttribute("r", r.toFixed(1));
        ring.querySelector("text")?.setAttribute("y", (-r - 3).toFixed(1));
      });
      lines.forEach((line, index) => {
        line.setAttribute("x1", screen[index].x.toFixed(1));
        line.setAttribute("y1", screen[index].y.toFixed(1));
        line.setAttribute("x2", screen[index + 1].x.toFixed(1));
        line.setAttribute("y2", screen[index + 1].y.toFixed(1));
      });
      const measured = joined ? measure(points, document.lattice) : null;
      if (label && measured) {
        // Beside the distance's line, the angle's vertex, the dihedral's axis.
        const [a, b] = screen.length === 3 ? [screen[1], screen[1]] : [screen[screen.length / 2 - 1], screen[screen.length / 2]];
        label.setAttribute("x", ((a.x + b.x) / 2 + 8).toFixed(1));
        label.setAttribute("y", ((a.y + b.y) / 2 - 8).toFixed(1));
        label.textContent = formatMeasurement(measured);
      }
    });
  }, [runtime, handle, drawn, joined, settings, document]);

  if (!drawn.length) return null;
  const ink = outlineColor(settings.background);
  const halo = settings.background;
  return (
    <svg
      ref={svgRef}
      className="pick-marks pointer-events-none absolute inset-0 h-full w-full"
      aria-hidden="true"
      data-picked={drawn.length}
    >
      {joined &&
        drawn.slice(1).map((_, index) => (
          <line key={index} data-join={index} stroke={ink} strokeWidth={1.5} strokeDasharray="5 4" />
        ))}
      {drawn.map((atom, index) => (
        <g key={`${atom.site}:${atom.image.join(",")}`} data-ring={index} data-site={atom.site}>
          <circle fill="none" stroke={halo} strokeWidth={4} strokeOpacity={0.7} />
          <circle fill="none" stroke={ink} strokeWidth={1.75} />
          {drawn.length <= 20 && (
            <text textAnchor="middle" fontSize={11} fill={ink} stroke={halo} strokeWidth={3} paintOrder="stroke">
              {index + 1}
            </text>
          )}
        </g>
      ))}
      {joined && (
        <text data-value="" fontSize={12} fill={ink} stroke={halo} strokeWidth={3} paintOrder="stroke" className="tabular-nums" />
      )}
    </svg>
  );
}
