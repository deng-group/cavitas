import { ATOM_RADII_OPTIONS } from "./StructureSizes";


import { sizesFor } from "../../lib/sizes";

import { Note, Row, Segmented, SliderRow, Toggle } from "../../ui/controls";
import { Fold } from "../../ui/Fold";

import type { PartDocument, PartStyleDocument, SceneDocument, Settings } from "../../types";

export type PartStyleKey = keyof PartStyleDocument;

/** The same headroom the scene-wide fog slider offers. */
export const PART_FOG_MAX = 10;

/** One optional numeric departure, with inheritance visible rather than implicit. */
export function PartNumberOverride({
  label,
  hint,
  field,
  style,
  inherited,
  set,
  min = 0,
  max = 1,
}: {
  label: string;
  hint: string;
  field: "opacity" | "periodicOpacity" | "fog" | "atomScale" | "stickRadius";
  style: PartStyleDocument;
  inherited: number;
  set(key: PartStyleKey, value: string | number | undefined): void;
  min?: number;
  max?: number;
}) {
  const own = style[field];
  return (
    <>
      <Row label={label} hint={hint}>
        <Toggle
          checked={own !== undefined}
          onChange={(enabled) => set(field, enabled ? inherited : undefined)}
          ariaLabel={`${own === undefined ? "Override" : "Inherit"} ${label.toLowerCase()}`}
        />
      </Row>
      {own !== undefined && (
        <SliderRow
          label="Set to"
          value={own}
          onChange={(value) => set(field, value)}
          min={min}
          max={max}
          tone="quiet"
        />
      )}
    </>
  );
}

/** The sparse style one Python-defined named part contributes to the cascade. */
export function PartStyleControls({
  part,
  document,
  settings,
  set,
}: {
  part: PartDocument;
  document: SceneDocument;
  settings: Settings;
  set(name: string, key: PartStyleKey, value: string | number | undefined): void;
}) {
  const style = part.style ?? {};
  const guestSites = new Set(document.guestIndices);
  const guest = part.sites.length > 0 && part.sites.every((site) => guestSites.has(site));
  const inheritedSizes = sizesFor(settings, guest);
  const inheritedOpacity = guest ? settings.guestOpacity : settings.frameworkOpacity;
  const inheritedPeriodic = guest ? settings.periodicGuestOpacity : settings.periodicOpacity;
  const changed = Object.keys(style).length;
  const change = (key: PartStyleKey, value: string | number | undefined) =>
    set(part.name, key, value);
  return (
    <Fold
      id={`structure.atoms.part.${part.name}`}
      title={part.name}
      value={changed ? `${changed} own` : "inherit"}
    >
      <Note>
        {part.sites.length} {part.sites.length === 1 ? "atom" : "atoms"}. Each field left off
        follows the framework or guest setting that atom already has.
      </Note>
      <PartNumberOverride
        label="Opacity"
        hint="How solid this set is in the cell under study"
        field="opacity"
        style={style}
        inherited={inheritedOpacity}
        set={change}
      />
      <PartNumberOverride
        label="Neighbour opacity"
        hint="How far repeated copies fade; zero hides them and one keeps their full strength"
        field="periodicOpacity"
        style={style}
        inherited={inheritedPeriodic}
        set={change}
      />
      <PartNumberOverride
        label="Fog level"
        hint="How strongly this set recedes with depth; zero keeps it crisp"
        field="fog"
        style={style}
        inherited={settings.fog}
        set={change}
        max={PART_FOG_MAX}
      />
      <Row label="Radius" hint="Which table sizes this set's spheres">
        <Toggle
          checked={style.atomRadii !== undefined}
          onChange={(enabled) => change("atomRadii", enabled ? inheritedSizes.radii : undefined)}
          ariaLabel={`${style.atomRadii === undefined ? "Override" : "Inherit"} radius table`}
        />
      </Row>
      {style.atomRadii !== undefined && (
        <Row label="Set to" tone="quiet">
          <Segmented
            value={style.atomRadii}
            options={ATOM_RADII_OPTIONS}
            onChange={(value) => change("atomRadii", value)}
            ariaLabel={`Radius table for ${part.name}`}
          />
        </Row>
      )}
      <PartNumberOverride
        label="Atom scale"
        hint="How large this set's spheres are as a fraction of their radius"
        field="atomScale"
        style={style}
        inherited={inheritedSizes.scale}
        set={change}
      />
      <PartNumberOverride
        label="Bond radius · Å"
        hint="How thick this set's sticks are"
        field="stickRadius"
        style={style}
        inherited={inheritedSizes.stick}
        set={change}
        max={0.4}
      />
    </Fold>
  );
}