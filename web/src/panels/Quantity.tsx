import type { Quantity } from "../state/properties";

/** What a plot's y axis is and its unit, on the line above the plot. */
export function AxisTitle({ quantity, relative }: { quantity: Quantity; relative: boolean }) {
  return (
    <p className="pt-1 text-[11px] text-ink-muted">
      <Symbol quantity={quantity} relative={relative} />
      {quantity.unit && <> (<Unit unit={quantity.unit} />)</>}
    </p>
  );
}

export function Symbol({ quantity, relative = false }: { quantity: Quantity; relative?: boolean }) {
  return (
    <span className="quantity italic">
      {relative ? "Δ" : ""}
      {quantity.symbol}
      {quantity.sub && <sub className="not-italic">{quantity.sub}</sub>}
    </span>
  );
}

export function Unit({ unit }: { unit: Quantity["unit"] }) {
  if (unit !== "eV/Å") return <>{unit}</>;
  return (
    <span className="quantity">
      eV Å<sup>−1</sup>
    </span>
  );
}
