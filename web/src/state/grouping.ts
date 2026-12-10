import type { SceneDocument } from "../types";

/**
 * Moving the cavity list from one grouping to another.
 *
 * Which cavities count as one symmetry family is a tolerance, and it is the one
 * decision in a cavity search a reader is entitled to change after the fact: it
 * is a property of the material rather than of the search, no default can answer
 * it, and it decides every label in the list. The scene carries every grouping
 * its cavities admit — see `GroupingRung` — so moving between them is reading a
 * table, not starting a search, and a saved page can do it too.
 *
 * A rung rewrites the labels, and a label is what this page files everything
 * under: an override, a pose, an open row, the badge stamped on the marker in
 * the scene. So the move is one transform over all of them at once, driven by a
 * rename taken cavity by cavity. Nothing is looked up by name across the move —
 * the cavity's own `index` is the identity, and the name is what changes.
 *
 * It is always computed from the scene as Python built it rather than from the
 * rung on screen, so the rungs are independent of each other: stepping up the
 * ladder and back down again lands on exactly what the scene arrived with.
 */
export function groupName(label: string): string {
  return label.replace(/\d+$/, "") || label;
}

/** The rung a document's own labels were written at, or the loosest it carries. */
export function documentRung(document: SceneDocument): number {
  const grouping = document.grouping;
  if (!grouping || !grouping.rungs.length) return 0;
  const index = grouping.index ?? 0;
  return index >= 0 && index < grouping.rungs.length ? index : 0;
}

export interface Regrouping {
  document: SceneDocument;
  /** Every cavity's old label against its new one, for whatever is filed by name. */
  rename: Map<string, string>;
}

/**
 * The scene as the rung at `place` groups it: labels, families, and colour.
 *
 * The cavities keep their radii, their positions and their order — a tolerance
 * changes none of those — and take the rung's label, the group that label
 * belongs to, and its family. The guests follow, because a guest is filed under
 * the label of the cavity it sits in.
 *
 * **A family is drawn in one colour, and it is the colour of its largest
 * cavity.** Python hands out the palette by free radius, which is the right
 * reading of a scene whose cavities are not related: two voids of the same size
 * are the same kind of site. But once two cavities are one family they are the
 * same void repeated, and drawing `B5` in a different colour from `B1` because
 * it measures a tenth of an angstrom smaller says the opposite of what the
 * grouping just said. The cavities arrive ranked by radius, so the first member
 * of a family is its largest, and a family that is one cavity keeps its own
 * colour — which is why the size palette survives untouched in a scene where no
 * family has a second member.
 */
export function regroup(document: SceneDocument, place: number): Regrouping {
  const rung = document.grouping?.rungs[place];
  if (!rung) return { document, rename: new Map() };

  const familyOf = new Map<number, number>();
  const colorOf = new Map<number, string>();
  rung.families.forEach((family, index) => {
    const first = document.cavities.find((cavity) => cavity.index === family[0]);
    family.forEach((cavity) => {
      familyOf.set(cavity, index);
      if (first) colorOf.set(cavity, first.color);
    });
  });

  const rename = new Map<string, string>();
  const cavities = document.cavities.map((cavity) => {
    const label = rung.labels[cavity.index] ?? cavity.label;
    rename.set(cavity.label, label);
    return {
      ...cavity,
      label,
      group: groupName(label),
      family: familyOf.get(cavity.index) ?? cavity.family,
      color: colorOf.get(cavity.index) ?? cavity.color,
    };
  });
  const guests = document.guests.map((guest) => ({
    ...guest,
    label: rename.get(guest.label) ?? guest.label,
  }));
  // A region is filed under its lead cavity's label, which is how its colour, its overrides and its hiding find it, so
  // it is renamed with the cavity and takes the cavity's new colour.
  const colorOfLabel = new Map(cavities.map((cavity) => [cavity.label, cavity.color]));
  const regions = document.cavityRegions;
  const cavityRegions = regions && {
    ...regions,
    regions: regions.regions.map((region) => {
      const label = rename.get(region.label) ?? region.label;
      return {
        ...region,
        label,
        members: region.members.map((member) => rename.get(member) ?? member),
        color: colorOfLabel.get(label) ?? region.color,
      };
    }),
  };
  return { document: { ...document, cavities, guests, ...(cavityRegions ? { cavityRegions } : {}) }, rename };
}

/** A record filed by cavity label, carried across a rename. */
export function renamed<T>(values: Record<string, T>, rename: Map<string, string>): Record<string, T> {
  const out: Record<string, T> = {};
  for (const [label, value] of Object.entries(values)) out[rename.get(label) ?? label] = value;
  return out;
}
