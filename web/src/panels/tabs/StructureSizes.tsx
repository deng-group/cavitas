import type { ReactNode } from "react";
import { useRef } from "react";

import { atomRadius } from "../../viewer/drawn";

import { sizesDepart, sizesFor } from "../../lib/sizes";

import { Row, Segmented, SliderRow, Toggle } from "../../ui/controls";
import { Fold } from "../../ui/Fold";

import type { AtomRadii, Settings } from "../../types";

/**
 * The ways of drawing atoms that are worth one press, and what each one is.
 *
 * Not a setting. Every one of these is a combination of the three controls
 * underneath it -- which table sizes the spheres, how much of that radius is
 * drawn, and how thick the sticks are -- so a stored "mode" beside them could
 * only ever come to disagree with the picture. The name is read back off the
 * numbers instead, which means a preset is selected exactly when the scene is
 * the thing the preset names, and nothing is selected the moment a slider moves.
 *
 * This is PyMOL's arrangement and it is the right one: there, `show spheres`
 * and `show sticks` are independent and the presets in the Action menu are
 * scripted bundles of them rather than a fourth kind of thing.
 *
 * `Ball & stick` is van der Waals at 0.28 rather than at PyMOL's own 0.25,
 * because 0.28 is what this viewer drew before there was a choice: pressing it
 * restores a figure made against an older build exactly.
 */
export const ATOM_PRESETS: {
  /** One word, because four pills share a panel narrower than the words are. */
  label: string;
  /** The full name, which the pill has no room for. */
  title: string;
  radii: AtomRadii;
  scale: number;
  stick: number;
}[] = [
  {
    label: "Covalent",
    title: "Covalent — bonded size",
    radii: "covalent",
    scale: 1,
    stick: 0.12,
  },
  {
    label: "Whole",
    title: "Space-filling — van der Waals",
    radii: "vdw",
    scale: 1,
    stick: 0,
  },
  {
    label: "Ball",
    title: "Ball and stick",
    radii: "vdw",
    scale: 0.28,
    stick: 0.12,
  },
  { label: "Stick", title: "Bonds only", radii: "vdw", scale: 0, stick: 0.12 },
];

/** The two tables, as the panel names them. */
export const ATOM_RADII_OPTIONS: { value: AtomRadii; label: string; title: string }[] = [
  {
    value: "covalent",
    label: "Bonded",
    title: "The size an atom has while bonded",
  },
  {
    value: "vdw",
    label: "Whole",
    title: "The van der Waals radius, which the cavities were measured against",
  },
];

/** What each preset claims, in the one line the fold has room for. */
export const PRESET_NOTE: Record<string, string> = {
  Covalent: "Atoms at the size they have while bonded, so they just touch.",
  Whole: "Every atom at its van der Waals radius, which the cavities were measured against.",
  Ball: "Small atoms and visible bonds, as this viewer drew before.",
  Stick: "Bonds alone; the joints are capped at the bond's own radius.",
};

/**
 * Which preset the scene is currently sitting on, if any.
 *
 * With the atoms off there is no table in the picture to disagree about, so
 * `Stick` matches whichever one the setting happens to hold.
 */
export function presetName(radii: AtomRadii, scale: number, stick: number): string {
  const match = ATOM_PRESETS.find(
    (preset) =>
      preset.scale === scale && preset.stick === stick && (scale === 0 || preset.radii === radii),
  );
  return match?.label ?? "";
}

/**
 * A representation, with the switch that turns it off in its own header.
 *
 * Off is a size of zero rather than a boolean beside the size, because two
 * fields that can disagree about whether something is drawn is one field too
 * many -- and because zero is already how this viewer says "not at all" for the
 * fog and for the cavity count. What the switch has to add is the way back: a
 * size that went to zero would otherwise come back at whatever the slider's
 * minimum happened to be, so the last size it was at is what it returns to.
 */
export function LayerFold({
  id,
  title,
  size,
  onSize,
  fallback,
  children,
}: {
  id: string;
  title: string;
  size: number;
  onSize(size: number): void;
  /** What to open at when it has never been on in this window. */
  fallback: number;
  children: ReactNode;
}) {
  const last = useRef(fallback);
  if (size > 0) last.current = size;
  return (
    <Fold
      id={id}
      inactive={!(size > 0)}
      title={title}
      value={size > 0 ? size.toFixed(2) : "off"}
      control={
        <span data-python="atom-drawing"><Toggle
          checked={size > 0}
          onChange={(on) => onSize(on ? last.current : 0)}
          ariaLabel={`Draw ${title.toLowerCase()}`}
        /></span>
      }
    >
      {children}
    </Fold>
  );
}

/**
 * One half of the scene drawn from sizes of its own rather than the scene's.
 *
 * The tab used to ask the size question twice -- once under `Framework atoms`
 * and once under `Guest atoms` -- as two presets, two radius tables and four
 * sliders, with nothing saying they were the same three quantities. A carbon in
 * the framework and a carbon in the guest sitting in it are the same element at
 * the same radius, so the ordinary case is one answer for the picture, and it
 * used to cost two sets of drags kept in step by hand.
 *
 * What it must not cost is the readings that genuinely want two: a guest drawn
 * thin against the walls it is being fitted to, or a framework at bonded size
 * with its loading drawn whole. Those are this. The question is asked once for
 * the whole scene and the exception sits inside the group it is an exception
 * for, because the only reason to set a departure is to read it against the
 * numbers it departs from.
 *
 * It is a row and not a section of its own. The group it sits in is already the
 * section -- `Framework`, `Guests` -- and a fold holding one fold holding three
 * sliders is two headings for one question. The switch is therefore the first
 * thing in the group that is not a reading, and the sizes appear directly under
 * it when it is on.
 *
 * The numbers stay in the settings while the switch is off, so turning it off
 * and on again comes back to where it was left. That is what makes the switch
 * worth pressing twice, and pressing it twice is how the two readings get
 * compared at all.
 */
export function OwnSizes({
  guest,
  settings,
  patch,
  symbols,
}: {
  guest: boolean;
  settings: Settings;
  patch(values: Partial<Settings>): void;
  symbols: string[];
}) {
  const on = sizesDepart(settings, guest);
  const { radii, scale, stick } = sizesFor(settings, guest);
  const half = guest ? "guests" : "framework";
  // One patch shape per half, so every control below says which half it sets
  // once rather than in three ternaries of its own.
  const set = (values: { radii?: AtomRadii; scale?: number; stick?: number }): void =>
    patch(
      guest
        ? {
            ...(values.radii === undefined ? {} : { guestAtomRadii: values.radii }),
            ...(values.scale === undefined ? {} : { guestAtomScale: values.scale }),
            ...(values.stick === undefined ? {} : { guestStickRadius: values.stick }),
          }
        : {
            ...(values.radii === undefined ? {} : { frameworkAtomRadii: values.radii }),
            ...(values.scale === undefined ? {} : { frameworkAtomScale: values.scale }),
            ...(values.stick === undefined ? {} : { frameworkStickRadius: values.stick }),
          },
    );
  return (
    <>
      <Row settingKey={guest ? "guestStyleOverride" : "frameworkStyleOverride"}
        label="Own sizes"
        hint={`Draw the ${half} from a radius table, a scale and a bond width of their own`}
      >
        <Toggle
          checked={on}
          onChange={(value) =>
            patch(guest ? { guestStyleOverride: value } : { frameworkStyleOverride: value })
          }
          ariaLabel={`Draw the ${half} at sizes of their own`}
        />
      </Row>
      {on && (
        <>
          <Row settingKey={guest ? "guestAtomRadii" : "frameworkAtomRadii"}
            label="Radius"
            hint="Which table sizes the sphere: the room an atom keeps, or the size it has while bonded"
          >
            <Segmented
              value={radii}
              options={ATOM_RADII_OPTIONS}
              onChange={(value) => set({ radii: value })}
              ariaLabel={`Radius table for the ${half}`}
            />
          </Row>
          <SliderRow settingKey={guest ? "guestAtomScale" : "frameworkAtomScale"}
            label="Atoms"
            hint={`How large a sphere of the ${half} is drawn, as a fraction of its own radius`}
            info={drawnSizes({ symbols, radii, scale, stickRadius: stick, rule: false })}
            value={scale}
            onChange={(value) => set({ scale: value })}
            min={0}
            max={1}
          />
          <SliderRow settingKey={guest ? "guestStickRadius" : "frameworkStickRadius"}
            label="Bonds · Å"
            hint={`How thick a bond of the ${half} is drawn`}
            value={stick}
            onChange={(value) => set({ stick: value })}
            min={0}
            max={0.4}
          />
        </>
      )}
    </>
  );
}

/** How many elements a size readout names before it stops and says so. */
export const SIZES_LISTED = 6;

/**
 * What a sphere scale comes out as, in angstrom, for the elements actually here.
 *
 * The scale is a fraction of each element's van der Waals or covalent radius, so
 * the fraction on its own says nothing about how big anything is drawn — and the
 * number a structure is discussed in is angstrom, not a fraction. Naming the
 * elements present rather than a fixed few also says which table is in force: an
 * aluminium here is 2.25 A and not the 1.5 A placeholder 3Dmol's own table would
 * have given a metal it had never heard of.
 *
 * It is behind the info glyph on the scale's own label rather than set as a note
 * under it. The panel is a column of rows and this is four lines of arithmetic
 * that changes on every frame of a drag: standing open it pushed the controls
 * below it down the tab and was the loudest thing in the section, for a reading
 * wanted once — when the scale is being decided — and never again.
 *
 * The largest atoms are named first, and a structure with more elements than
 * will fit is cut off rather than run on: the point is the size of the scale,
 * which the first few make as well as all of them would.
 */
export function drawnSizes({
  symbols,
  radii,
  scale,
  stickRadius,
  /**
   * Whether to open with what the scale is a fraction of.
   *
   * The sentence is true of every scale on this tab and is worth one reading,
   * not three: the shared control states it, and a departure under it prints its
   * own sizes and nothing else.
   */
  rule = true,
}: {
  symbols: string[];
  radii: AtomRadii;
  scale: number;
  stickRadius: number;
  rule?: boolean;
}): ReactNode {
  // Sorted by what is actually drawn rather than by one of the two tables: the
  // six largest atoms under van der Waals are not the six largest under
  // covalent, so a fixed sort would name the wrong elements half the time.
  const drawn = (symbol: string) => atomRadius(symbol, radii, scale, stickRadius);
  const elements = [...new Set(symbols)].sort((one, other) => drawn(other) - drawn(one));
  // Every atom is the same size once the spheres are off, and six copies of one
  // number say less than the stick radius field just above already does.
  if (!elements.length || !(scale > 0)) return null;
  const listed = elements.slice(0, SIZES_LISTED);
  return (
    <>
      {rule
        ? `1.00 draws every atom at its ${radii === "covalent" ? "covalent" : "van der Waals"} radius. `
        : ""}
      At {scale.toFixed(2)}:{" "}
      <span className="font-mono tabular-nums text-ink">
        {listed.map((element) => `${element} ${drawn(element).toFixed(2)}`).join(" · ")}
      </span>{" "}
      Å{elements.length > listed.length ? `, and ${elements.length - listed.length} more` : ""}.
    </>
  );
}