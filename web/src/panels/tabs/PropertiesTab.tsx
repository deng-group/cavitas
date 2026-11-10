import { useRuntime } from "../../state/runtime";
import { useMemo } from "react";
import { frameCount, usePlayhead } from "../../state/frame-list";
import { SERIES, plotted, readProperties, seriesAvailable, valuesAt, type Properties, type Quantity } from "../../state/properties";
import { useScene } from "../../state/store";
import { Row, Section, Segmented, Toggle } from "../../ui/controls";
import { PropertyPlot } from "../PropertyPlot";
import { LayerCharts } from "./LayerCharts";

/**
 * What each frame's calculation said: energy, forces, stress.
 *
 * A sequence is plotted, one series at a time, against where each frame
 * stands, and the plot is a way to reach a frame as the rail is -- the one
 * control in this panel that moves the playhead, because it draws each
 * frame's data rather than saying which frame is on screen. A single
 * structure has nothing to plot against, so its values are a table.
 *
 * Only the table reads the playhead. The plot moves its own marker from the
 * playhead feed, so the tab above it is not rendered again on every frame.
 */
export function PropertiesTab() {
  const runtime = useRuntime();
  const document = useScene((state) => state.document);
  const settings = useScene((state) => state.settings);
  const patch = useScene((state) => state.patch);
  const properties = useMemo(() => readProperties(document), [document]);
  const available = useMemo(() => (properties ? seriesAvailable(properties) : []), [properties]);
  const series = available.includes(settings.propertySeries) ? settings.propertySeries : available[0];
  const relative = series === "energy" && settings.propertyRelative;
  const values = useMemo(() => (properties && series ? plotted(properties, series, relative) : []), [properties, series, relative]);
  if (!properties) return <>{document.layers && Object.values(document.layers).some(l => l.charts?.length) ? null : <Nothing />}<LayerCharts /></>;
  if (properties.count < 2 || properties.count !== frameCount(runtime)) return <><Values properties={properties} /><LayerCharts /></>;

  const entry = SERIES.find(({ key }) => key === series)!;
  return (
    <>
      <Section>
        {available.length > 1 && (
          <Row settingKey="propertySeries">
          <Segmented
            value={series}
            options={available.map((key) => {
              const { label, quantity } = SERIES.find((each) => each.key === key)!;
              return { value: key, label: <Symbol quantity={quantity} />, title: label };
            })}
            onChange={(propertySeries) => patch({ propertySeries })}
            ariaLabel="Series plotted"
            wide
          />
          </Row>
        )}
        <p className="pt-1 text-[11px] text-ink-muted">
          <Symbol quantity={entry.quantity} relative={relative} /> (<Unit unit={entry.quantity.unit} />)
        </p>
        <PropertyPlot
          properties={properties}
          values={values}
          quantity={entry.quantity}
          relative={relative}
        />
        {series === "energy" && (
          <Row settingKey="propertyRelative">
            <Toggle
              checked={settings.propertyRelative}
              onChange={(propertyRelative) => patch({ propertyRelative })}
              ariaLabel="Plot energy from the first frame"
            />
          </Row>
        )}
      </Section>
      <Values properties={properties} />
      <LayerCharts />
    </>
  );
}

function Values({ properties }: { properties: Properties }) {
  const { index } = usePlayhead();
  const rows = valuesAt(properties, properties.count > 1 ? Math.max(0, Math.min(properties.count - 1, index)) : 0);
  return (
    <Section>
      <dl className="grid grid-cols-[1fr_auto] items-baseline gap-x-4 gap-y-1">
        {rows.map((row) => (
          <div key={row.key} className="contents">
            <dt className="min-w-0 truncate text-ink-muted">
              {row.label} <span className="text-[11px] text-ink-faint"><Symbol quantity={row.quantity} /></span>
            </dt>
            <dd className="font-mono text-[11px] tabular-nums text-ink" data-property={row.key}>
              {row.value.toFixed(row.digits)} <span className="text-ink-faint"><Unit unit={row.quantity.unit} /></span>
            </dd>
          </div>
        ))}
      </dl>
    </Section>
  );
}

function Symbol({ quantity, relative = false }: { quantity: Quantity; relative?: boolean }) {
  return (
    <span className="quantity italic">
      {relative ? "Δ" : ""}
      {quantity.symbol}
      {quantity.sub && <sub className="not-italic">{quantity.sub}</sub>}
    </span>
  );
}

function Unit({ unit }: { unit: Quantity["unit"] }) {
  if (unit !== "eV/Å") return <>{unit}</>;
  return (
    <span className="quantity">
      eV Å<sup>−1</sup>
    </span>
  );
}

/** A scene whose frames carried no values: what the tab reads, and how to give it some. */
function Nothing() {
  return (
    <p className="py-3 text-xs leading-snug text-ink-muted">
      These frames carry no energy, forces or stress. They are read from each frame's ASE calculator, its{" "}
      <code>info</code> and <code>arrays</code>, a pymatgen <code>Vasprun</code>, or an extended XYZ file; or pass them
      with <code>View(frames, properties=&#123;"energy": [...]&#125;)</code>.
    </p>
  );
}
