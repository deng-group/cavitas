import { isRemembered, SETTING_KEYS, travelsWithAll, type Settings } from "./schema";
import { checkValue } from "./validate";

/**
 * What a device keeps of the settings, and what a kept record may put back
 * (`spec/settings/component.md`, "Remembering"). The wiring to the running
 * scene stays with studio (`state/persistence.ts`, `state/memory.ts`); the
 * rules are here, under the one declaration.
 */

/** The value as a dictionary, or an empty one if it is anything else. */
export function plainObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

/**
 * The settings a record still holds that this build knows what to do with.
 *
 * The schema is the only description of what each stored field accepts.
 */
export function sanitizedSettings(value: unknown, kept: (key: string) => boolean = isRemembered): Partial<Settings> {
  const source = plainObject(value);
  // Field by field against the schema, through the same check every other door
  // uses (`validate.ts`). A record is not a change somebody is making: it is
  // what an older build wrote, and a key that fails is dropped without comment,
  // so a record that has half rotted still restores the half that has not. A key
  // this build has never heard of is dropped too, which is why the loop is over
  // the schema's keys and not the record's.
  const settings: Partial<Settings> = {};
  for (const key of SETTING_KEYS) {
    if (!(key in source)) continue;
    // A figure key is a property of one cell's picture and was never the
    // device's to hold. Dropping it on read rather than only on write is what
    // makes a record written by an older build safe: a device carrying
    // `repeat.b.count = 9` from before the scopes existed goes inert the moment
    // this build loads, instead of reopening every cell at nine cells deep.
    if (!kept(key)) continue;
    const read = checkValue(key, source[key]);
    if (read.ok) (settings as Record<keyof Settings, unknown>)[key] = read.value;
  }
  return settings;
}

/** A shared-everything set, every key the window does not keep to itself. */
export function sanitizedForced(value: unknown): Partial<Settings> {
  return sanitizedSettings(value, travelsWithAll);
}

/**
 * The settings that changed between two readings of the panel.
 *
 * This is what separates a preference from a property of one figure. Only the
 * settings a hand actually moved are written, so opening a scene styled from
 * Python leaves the record exactly as it was and the next scene is not quietly
 * restyled by it. Compared as JSON because a repeat is a small object and a
 * shallow comparison would call every reading of it a change.
 *
 * A figure key is dropped however it was moved. "Draw three cells" and "draw
 * the polyhedra" are statements about this cell's picture, not about how this
 * person likes the viewer, so a hand on that control changes the picture and
 * leaves the device alone. See `schema.ts` for which keys those are and why.
 */
export function touched(before: Settings, after: Settings): Partial<Settings> {
  const changed: Partial<Settings> = {};
  for (const key of Object.keys(after) as (keyof Settings)[]) {
    if (!isRemembered(key)) continue;
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) {
      (changed as Record<keyof Settings, unknown>)[key] = after[key];
    }
  }
  return changed;
}

/**
 * What a hand on the panel sends while every setting is shared: this viewer's
 * whole set, once it enters the mode or once any travelling key moves, and
 * nothing — the set dropped — once it leaves. Null when there is nothing to
 * say about it.
 */
export function forcedChange(before: Settings, after: Settings): { forced: Partial<Settings> | undefined } | null {
  if (after.syncSettings !== "all") return before.syncSettings === "all" ? { forced: undefined } : null;
  const moved = before.syncSettings !== "all" ||
    SETTING_KEYS.some((key) => travelsWithAll(key) && JSON.stringify(before[key]) !== JSON.stringify(after[key]));
  if (!moved) return null;
  return {
    forced: Object.fromEntries(SETTING_KEYS.filter(travelsWithAll).map((key) => [key, after[key]])) as Partial<Settings>,
  };
}
