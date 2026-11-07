import { z } from "zod";

/**
 * Where a setting belongs, which decides what is remembered and what travels.
 *
 * figure
 *   A property of this cell's picture: which elements of the document are in
 *   it, or how the output itself is framed. It comes from the Python call or
 *   from the default, on every run. It is never written to the device record
 *   and never sent to another viewer, so a repeat dragged in one cell cannot
 *   reach a cell whose call did not ask for one. The way to keep it is the
 *   panel's "Copy this view as Python".
 *
 * opening
 *   How the person had the viewer set up: remembered on the device, taken by a
 *   viewer as it opens, never pushed into one already open. Either because
 *   arriving would move something under a hand, or because arriving has a side
 *   effect -- `findCavitiesOnOpen` would start a kernel search in every open
 *   viewer that has none.
 *
 * live
 *   How the same elements are drawn: sizes, colours, light, haze, marker style,
 *   labels. Remembered on the device and pushed to every open viewer, because a
 *   sphere size chosen in one picture is the size the next picture wants too.
 *
 * Every key declares one. There is no default, and `scripts/schema.test.ts`
 * fails if a key is added without one, because a silent default is exactly how
 * `repeat` came to be remembered as a personal preference.
 */
export type SettingScope = "figure" | "opening" | "live";

/**
 * Where a setting lives once machines are linked (`spec/desktop/cloud-link.md`,
 * "Settings: every one addressed, validated and placed"; `spec/settings/component.md`).
 *
 * scene
 *   Synced with the pane it draws: colours, radii, labels, cuts, the repeat.
 *   Everything in the scene stays in step across the link.
 *
 * workspace
 *   Synced with the Workspace rather than one pane: how its viewers share.
 *
 * machine
 *   Kept by the machine it is on and never sent: the window and its panel,
 *   the input devices, what spends this machine's time (a search started on
 *   opening, how closely it searches). A machine with no GPU and one with a
 *   GPU do not want the same.
 *
 * The scope answers what a device remembers and what reaches its other open
 * viewers; the place answers what crosses to another machine. Every key gives
 * both, in one declaration: `live.scene(...)`, `opening.machine(...)`. There is
 * no bare `live(...)`, so a key without a place does not compile, and
 * `scripts/schema.test.ts` checks the answers reach the JSON Python and Rust read.
 */
export type SettingPlace = "scene" | "workspace" | "machine";

export const SETTING_PLACE_NAMES: readonly SettingPlace[] = ["scene", "workspace", "machine"];

type Declare = <T extends z.ZodType>(schema: T) => T;

export function scoped(scope: SettingScope): Record<SettingPlace, Declare> {
  const at = (place: SettingPlace): Declare => (schema) => schema.meta({ scope, place }) as typeof schema;
  return { scene: at("scene"), workspace: at("workspace"), machine: at("machine") };
}

export const figure = scoped("figure");

export const opening = scoped("opening");

export const live = scoped("live");
