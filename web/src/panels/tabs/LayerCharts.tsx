/** Layer series use PropertyPlot and its shared seek route (spec/engine/layers.md). */
import { useMemo } from "react";
import { useScene } from "../../state/store";
import { useRuntime } from "../../state/runtime";
import { layersFor } from "../../state/layers";
import { column } from "../../engine/layers/resources";
import { Section } from "../../ui/controls";
import type { Properties } from "../../state/properties";
import { PropertyPlot } from "../PropertyPlot";
import { AxisTitle } from "../Quantity";

/** What the lines of one chart are drawn in where they name no colour, in order. */
const LINE_COLORS = ["#1c7ed6", "#e8590c", "#2f9e44", "#ae3ec9", "#e03131", "#0c8599", "#b08900", "#868e96"];

/** The charts of the layers named in `of`, or of every layer. */
export function LayerCharts({ of }: { of?: readonly { id: string }[] }) {
  const runtime = useRuntime(), document = useScene(s => s.document);
  const charts = useMemo(() => [...layersFor(runtime).entries].flatMap(([id, layer]) =>
    (layer.value(layer.description.visible ?? true) ? layer.description.charts ?? [] : []).map(c => {
      const lines = c.lines ?? [{ label: "", points: c.points!, color: undefined }], [{ points }] = lines, still = Boolean(c.bars) || c.frames === null;
      const drawn = lines.map((line, index) => ({ label: line.label, color: line.color ?? (c.lines ? LINE_COLORS[index % LINE_COLORS.length] : undefined), values: line.points.map(p => p.y) }));
      return { key: `${id}:${c.id}`, layer: id, label: c.label, first: drawn[0], others: drawn.slice(1).map(({ values, color }) => ({ values, color: color! })), names: c.lines ? drawn : [], bars: Boolean(c.bars), still,
        quantity: { symbol: c.yLabel, unit: c.unit ?? "" },
        properties: { count: points.length, sites: 0, xs: points.map(p => p.x),
          frames: c.frames ? Array.from(column(c.frames, layer.resources, `charts.${c.id}.frames`)) : points.map((_, i) => i),
          placed: true, xLabel: c.xLabel, slopes: null, series: {} } satisfies Properties };
    })), [runtime, document.layers]);
  const shown = of ? charts.filter(c => of.some(({ id }) => id === c.layer)) : charts;
  return <>{shown.map(c => <Section key={c.key}><p className="text-xs text-ink-muted">{c.label}</p>
    {c.names.length > 0 && <p className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-ink-muted">
      {c.names.map(({ label, color }, index) => <span key={index} className="inline-flex items-center gap-1.5"><span aria-hidden className="h-0.5 w-3 rounded-full" style={{ background: color }} />{label}</span>)}
    </p>}
    <AxisTitle quantity={c.quantity} relative={false} />
    <PropertyPlot properties={c.properties} values={c.first.values} quantity={c.quantity} relative={false} color={c.first.color} others={c.others} bars={c.bars} still={c.still} />
  </Section>)}</>;
}
