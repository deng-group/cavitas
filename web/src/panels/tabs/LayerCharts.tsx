/** Layer series use PropertyPlot and its shared seek route (spec/engine/layers.md). */
import { useMemo } from "react";
import { useScene } from "../../state/store";
import { useRuntime } from "../../state/runtime";
import { layersFor } from "../../state/layers";
import { column } from "../../engine/layers/resources";
import { Section } from "../../ui/controls";
import type { Properties } from "../../state/properties";
import { PropertyPlot } from "../PropertyPlot";

export function LayerCharts() {
  const runtime = useRuntime(), document = useScene(s => s.document);
  const charts = useMemo(() => [...layersFor(runtime).entries].flatMap(([id, layer]) =>
    (layer.description.visible === false ? [] : layer.description.charts ?? []).filter(c => c.points.length).map(c => ({
      key: `${id}:${c.id}`, label: c.label, values: c.points.map(p => p.y), quantity: { symbol: c.yLabel, unit: c.unit ?? "" },
      properties: { count: c.points.length, sites: 0, xs: c.points.map(p => p.x),
        frames: c.frames ? Array.from(column(c.frames, layer.resources, `charts.${c.id}.frames`)) : c.points.map((_, i) => i),
        placed: true, xLabel: c.xLabel, slopes: null, series: {} } satisfies Properties,
    }))), [runtime, document.layers]);
  return <>{charts.map(c => <Section key={c.key}><p className="text-xs text-ink-muted">{c.label}</p>
    <PropertyPlot properties={c.properties} values={c.values} quantity={c.quantity} relative={false} />
  </Section>)}</>;
}
