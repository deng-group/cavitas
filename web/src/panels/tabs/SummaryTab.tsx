import { useMemo, type ReactNode } from "react";
import { useRuntime, type Runtime } from "../../state/runtime";
import { useScene } from "../../state/store";
import { frameCount, frameIndex, usePlayhead } from "../../state/frame-list";
import { framePresenceOf, sceneFrames, usePlayback } from "../../state/playback";
import { readProperties, type Properties } from "../../state/properties";
import { elementHex } from "../../lib/colors";
import { muted } from "../../lib/color";
import { composition, density, signed, stressTensor, summaryText, type Composition } from "../../lib/summary";
import type { LatticeDocument } from "../../types";
import { CopyButton } from "../../ui/CopyButton";
import { Fold } from "../../ui/Fold";
import { Formula } from "../../ui/Formula";
import { Note } from "../../ui/controls";
import { sitesOf } from "../../document/sites";

/**
 * The structure on screen at a glance: what it is made of, the cell it is in,
 * and what its calculation said -- one frame's numbers, as tables.
 *
 * It is the page a person reads before any other, so it opens with the
 * formula and every section below it is a table that can be read down a
 * column: counts and fractions right-aligned in the mono face, a stacked bar
 * in the elements' own colours for the share of the atoms, the cell as two
 * triplets, the stress as the tensor it is rather than six loose numbers.
 *
 * Energy, forces and stress are the Properties tab's numbers for the frame on
 * screen, read the same way (`state/properties.ts`); the plot over a sequence
 * stays there. Only the sections that read a frame's values subscribe to the
 * playhead, so a rail scrub does not recount the atoms.
 */
export function SummaryTab() {
  const runtime = useRuntime();
  const document = useScene((state) => state.document);
  const saturation = useScene((state) => state.settings.saturation);
  const properties = useMemo(() => readProperties(document), [document]);
  const frames = sceneFrames(runtime);
  // A loading series carries which sites each rung holds; only then does the
  // count change with the frame, and only then is the playhead read here.
  const presenceFrame = usePlayback((state) => (frames?.present ? state.index : -1));
  const made = useMemo(
    () => composition(sitesOf(document).symbols(), document.guestIndices, presenceFrame >= 0 ? framePresenceOf(frames, presenceFrame) : null),
    [document, frames, presenceFrame],
  );
  const color = (symbol: string) => muted(elementHex(symbol), saturation);

  return (
    <>
      <Head made={made} lattice={document.lattice} properties={properties} />
      <Fold id="summary.composition" title="Composition" value={`${made.elements.length} ${made.elements.length === 1 ? "element" : "elements"}`}>
        <CompositionTable made={made} color={color} />
      </Fold>
      <Fold id="summary.cell" title="Cell" value={<span className="quantity">{document.lattice.volume.toFixed(1)} Å<sup>3</sup></span>}>
        <CellTable made={made} lattice={document.lattice} />
      </Fold>
      {properties ? (
        <FrameValues properties={properties} atoms={made.atoms} />
      ) : (
        <Note>
          This frame carries no energy, forces or stress. They are read from an ASE calculator, <code>info</code>{" "}
          and <code>arrays</code>, a pymatgen <code>Vasprun</code> or an extended XYZ file, or passed with{" "}
          <code>View(frames, properties=&#123;...&#125;)</code>.
        </Note>
      )}
    </>
  );
}

/** The formula, how many atoms, and the copy of the whole tab. */
function Head({ made, lattice, properties }: { made: Composition; lattice: LatticeDocument; properties: Properties | null }) {
  const runtime = useRuntime();
  return (
    <div className="flex items-start gap-2 pt-1 pb-2">
      <div className="grid min-w-0 flex-1 gap-0.5">
        <Formula text={made.formula} className="summary-formula truncate text-ink" />
        <span className="text-[11px] text-ink-faint" data-summary="atoms">
          {made.atoms} {made.atoms === 1 ? "atom" : "atoms"}
          {made.guests > 0 && <> · {made.guests} guest</>}
          {made.units > 1 && (
            <>
              {" "}· <Formula text={made.reduced} /> × {made.units}
            </>
          )}
        </span>
      </div>
      <CopyButton
        title="Copy this summary"
        done="Summary copied"
        tooltip="left"
        text={() => summaryText({ composition: made, lattice, ...frameValues(properties, propertyFrame(properties, frameIndex(runtime), runtime)) })}
      />
    </div>
  );
}

/** The elements in Hill order: a bar of their share, then the table. */
function CompositionTable({ made, color }: { made: Composition; color(symbol: string): string }) {
  const guests = made.guests > 0;
  return (
    <>
      <div className="summary-bar" role="img" aria-label={made.elements.map((row) => `${row.symbol} ${row.atomPercent.toFixed(1)}%`).join(", ")}>
        {made.elements.map((row) => (
          <span
            key={row.symbol}
            style={{ flexGrow: row.count, background: color(row.symbol) }}
          />
        ))}
      </div>
      <table className="summary-table" data-summary="composition">
        <thead>
          <tr>
            <th scope="col">Element</th>
            <th scope="col">Count</th>
            {guests && <th scope="col" aria-description="Of these atoms, how many are a guest's">Guest</th>}
            <th scope="col" aria-description="Share of the atoms">at.%</th>
            <th scope="col" aria-description="Share of the mass, from standard atomic weights">wt.%</th>
          </tr>
        </thead>
        <tbody>
          {made.elements.map((row) => (
            <tr key={row.symbol} data-element={row.symbol}>
              <th scope="row">
                <span className="summary-swatch" style={{ background: color(row.symbol) }} aria-hidden />
                {row.symbol}
              </th>
              <td>{row.count}</td>
              {guests && <td className={row.guests ? "" : "summary-quiet"}>{row.guests || "–"}</td>}
              <td>{row.atomPercent.toFixed(1)}</td>
              <td>{row.massPercent === null ? "–" : row.massPercent.toFixed(1)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">Total</th>
            <td>{made.atoms}</td>
            {guests && <td>{made.guests}</td>}
            <td>100</td>
            <td>{made.mass === null ? "–" : "100"}</td>
          </tr>
        </tfoot>
      </table>
    </>
  );
}

/** The cell's six parameters as two triplets, then what they hold. */
function CellTable({ made, lattice }: { made: Composition; lattice: LatticeDocument }) {
  const rho = density(made.mass, lattice);
  return (
    <>
      <Triplet legend="Lengths" unit="Å" names={["a", "b", "c"]} values={lattice.lengths} digits={4} />
      <Triplet legend="Angles" unit="°" names={["α", "β", "γ"]} values={lattice.angles} digits={3} />
      <dl className="summary-readouts pt-1">
        <Readout label="Volume" value={lattice.volume.toFixed(2)} unit={<>Å<sup>3</sup></>} name="volume" />
        {made.mass !== null && <Readout label="Mass" value={made.mass.toFixed(2)} unit="g/mol" name="mass" />}
        {rho !== null && (
          <Readout label="Density" value={rho.toFixed(4)} unit={<>g cm<sup>−3</sup></>} name="density" />
        )}
      </dl>
    </>
  );
}

function Triplet({
  legend,
  unit,
  names,
  values,
  digits,
}: {
  legend: string;
  unit: string;
  names: [string, string, string];
  values: readonly number[];
  digits: number;
}) {
  return (
    <div className="grid gap-1 pb-1">
      <span className="text-[11px] text-ink-faint">
        {legend} <span className="font-mono">{unit}</span>
      </span>
      <div className="grid grid-cols-3 gap-1.5">
        {names.map((name, index) => (
          <span key={name} className="summary-cell" data-cell={name}>
            <span className="summary-cell-name">{name}</span>
            {values[index].toFixed(digits)}
          </span>
        ))}
      </div>
    </div>
  );
}

function Readout({ label, symbol, value, unit, name }: { label: string; symbol?: ReactNode; value: string; unit: ReactNode; name: string }) {
  return (
    <div className="contents">
      <dt className="min-w-0 truncate text-ink-muted">
        {label} {symbol && <span className="text-[11px] text-ink-faint">{symbol}</span>}
      </dt>
      <dd className="font-mono text-[11px] tabular-nums text-ink" data-summary={name}>
        {value} <span className="quantity text-ink-faint">{unit}</span>
      </dd>
    </div>
  );
}

/**
 * Which of the properties' frames is on screen: the playhead's, when the
 * properties are one value a frame of what the playhead moves through, else
 * the one the scene has.
 */
function propertyFrame(properties: Properties | null, index: number, runtime: Runtime): number {
  if (!properties || properties.count < 2 || properties.count !== frameCount(runtime)) return 0;
  return Math.max(0, Math.min(properties.count - 1, index));
}

function frameValues(properties: Properties | null, frame: number) {
  if (!properties) return {};
  const { series } = properties;
  const energy = series.energy?.[frame] ?? null;
  const first = series.energy?.find((value) => value !== null) ?? null;
  return {
    energy,
    relative: properties.count > 1 && energy !== null && first !== null ? energy - first : null,
    fmax: series.fmax?.[frame] ?? null,
    frms: series.frms?.[frame] ?? null,
    pressure: series.pressure?.[frame] ?? null,
    stress: series.stress?.[frame] ?? null,
  };
}

const finite = (value: number | null | undefined): value is number =>
  value !== null && value !== undefined && Number.isFinite(value);

/** Energy, forces and stress for the frame on screen: the one part of the tab that reads the playhead. */
function FrameValues({ properties, atoms }: { properties: Properties; atoms: number }) {
  const runtime = useRuntime();
  const { index } = usePlayhead();
  const frame = propertyFrame(properties, index, runtime);
  const values = frameValues(properties, frame);
  const hasEnergy = finite(values.energy) || finite(values.fmax) || finite(values.frms);
  const stress = values.stress && values.stress.length === 6 && values.stress.every(Number.isFinite) ? values.stress : null;
  const hasStress = Boolean(stress) || finite(values.pressure);
  const ev = "eV";
  const force = (
    <>
      eV Å<sup>−1</sup>
    </>
  );
  return (
    <>
      {hasEnergy && (
        <Fold id="summary.energy" title="Energy and forces" value={finite(values.energy) ? `${signed(values.energy, 3)} eV` : undefined}>
          <dl className="summary-readouts">
            {finite(values.energy) && (
              <>
                <Readout label="Energy" symbol={<i>E</i>} value={signed(values.energy, 4)} unit={ev} name="energy" />
                {atoms > 0 && (
                  <Readout label="Per atom" symbol={<i>E/N</i>} value={signed(values.energy / atoms, 4)} unit={ev} name="energyPerAtom" />
                )}
                {finite(values.relative) && (
                  <Readout label="From the first frame" symbol={<i>ΔE</i>} value={signed(values.relative, 4)} unit={ev} name="energyRelative" />
                )}
              </>
            )}
            {finite(values.fmax) && (
              <Readout label="Largest force" symbol={<i>F<sub className="not-italic">max</sub></i>} value={values.fmax.toFixed(3)} unit={force} name="fmax" />
            )}
            {finite(values.frms) && (
              <Readout label="RMS force" symbol={<i>F<sub className="not-italic">rms</sub></i>} value={values.frms.toFixed(3)} unit={force} name="frms" />
            )}
          </dl>
        </Fold>
      )}
      {hasStress && (
        <Fold
          id="summary.stress"
          title="Stress"
          info="In GPa, in ASE's sign: a positive component is tensile. Pressure is −tr σ / 3, positive under compression."
          value={finite(values.pressure) ? `p ${signed(values.pressure, 3)} GPa` : undefined}
        >
          {stress && <Tensor voigt={stress} />}
          {finite(values.pressure) && (
            <dl className="summary-readouts pt-1">
              <Readout label="Pressure" symbol={<i>p</i>} value={signed(values.pressure, 3)} unit="GPa" name="pressure" />
            </dl>
          )}
        </Fold>
      )}
    </>
  );
}

/** The stress as the symmetric tensor it is, in brackets, the repeated half in faint ink. */
function Tensor({ voigt }: { voigt: readonly number[] }) {
  const rows = stressTensor(voigt);
  const axes = ["x", "y", "z"] as const;
  return (
    <div className="grid gap-1">
      <span className="text-[11px] text-ink-faint">
        <span className="quantity italic">σ</span> <span className="font-mono">GPa</span>
      </span>
      <div className="summary-tensor" data-summary="stress">
        <span aria-hidden />
        <span className="summary-tensor-head" aria-hidden>
          {axes.map((axis) => (
            <span key={axis}>{axis}</span>
          ))}
        </span>
        <span className="summary-tensor-side" aria-hidden>
          {axes.map((axis) => (
            <span key={axis}>{axis}</span>
          ))}
        </span>
        <span className="summary-matrix" role="group" aria-label="Stress tensor in GPa">
          {rows.flatMap((row, i) =>
            row.map((value, j) => (
              <span
                key={`${i}${j}`}
                className={j < i ? "summary-quiet" : ""}
                aria-description={`σ${axes[i]}${axes[j]}`}
                data-component={`${axes[i]}${axes[j]}`}
              >
                {signed(value, 3)}
              </span>
            )),
          )}
        </span>
      </div>
    </div>
  );
}
