import type { AtomRadii, Settings } from "../types";

/**
 * How big an atom and how thick a bond is drawn, asked once for the whole page.
 *
 * The scene has one answer — a radius table, a scale and a stick radius — and
 * every atom and every bond in it is drawn from that answer. Either half of it,
 * the framework or the guests, may be told to depart.
 *
 * Which is a two-line rule that was written out four times: in the instanced
 * atoms, in the instanced bonds, in the framing that fits the camera to the
 * drawn radii, and in what the panel tells Python it drew. Four copies of a rule
 * is three chances for a scene to disagree with the picture saved from it, so
 * there is one copy and it lives here.
 *
 * Nothing is thrown away when a departure is turned off. The half's own numbers
 * stay in the settings, unread, so the switch comes back to the sizes it was
 * left at rather than to the defaults — a person comparing a shared reading
 * against a departed one presses the same switch twice and gets their two
 * readings, which is the whole reason to offer the switch.
 */

/** Enough of the settings to say how one half of the scene is drawn. */
export type SizeSettings = Pick<
  Settings,
  | "atomRadii"
  | "atomScale"
  | "stickRadius"
  | "frameworkStyleOverride"
  | "frameworkAtomRadii"
  | "frameworkAtomScale"
  | "frameworkStickRadius"
  | "guestStyleOverride"
  | "guestAtomRadii"
  | "guestAtomScale"
  | "guestStickRadius"
>;

/** The three numbers one half of the scene is actually drawn from. */
export interface DrawnSizes {
  radii: AtomRadii;
  /** Fraction of that radius a sphere is drawn at. Zero draws no spheres. */
  scale: number;
  /** Stick radius in angstrom. Zero draws no sticks. */
  stick: number;
}

/** Whether this half is drawn from its own sizes rather than the scene's. */
export function sizesDepart(settings: SizeSettings, guest: boolean): boolean {
  return guest ? settings.guestStyleOverride : settings.frameworkStyleOverride;
}

/** The sizes in force for one half of the scene, departure resolved. */
export function sizesFor(settings: SizeSettings, guest: boolean): DrawnSizes {
  if (!sizesDepart(settings, guest)) {
    return { radii: settings.atomRadii, scale: settings.atomScale, stick: settings.stickRadius };
  }
  return guest
    ? {
        radii: settings.guestAtomRadii,
        scale: settings.guestAtomScale,
        stick: settings.guestStickRadius,
      }
    : {
        radii: settings.frameworkAtomRadii,
        scale: settings.frameworkAtomScale,
        stick: settings.frameworkStickRadius,
      };
}

/**
 * Everything a change of size has to rebuild the instance buffers for.
 *
 * A half's own numbers are left out while it is following the scene, so dragging
 * a departed slider that nothing is reading does not rewrite four typed arrays
 * per frame. See `viewer/Viewport.tsx` for what this keys.
 */
export function sizeKey(settings: SizeSettings): unknown[] {
  const framework = sizesFor(settings, false);
  const guest = sizesFor(settings, true);
  return [framework.radii, framework.scale, framework.stick, guest.radii, guest.scale, guest.stick];
}
