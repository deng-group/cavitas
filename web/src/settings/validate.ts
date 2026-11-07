import type { z } from "zod";
import { SETTING_KEYS, SettingsSchema, type Settings } from "./schema";

/**
 * Validation at every door (`spec/settings/component.md`).
 *
 * A partial record arrives from the panel, Python, an agent, a remembered
 * record or the link, and is checked against the declaration field by field.
 * Either every value in it is good and the parsed values come back, or the
 * whole record is refused with each bad key named and why: nothing is applied
 * in part, so a record that half fits never leaves a scene half changed.
 *
 * A key this build does not declare is a refusal from a hand, Python or an
 * agent (a misspelling should be heard, not ignored), and is kept apart, not
 * refused, from the link and a remembered record: those carry what another
 * build wrote, which this one passes on rather than drops
 * (`cloud-link.md`: "A setting one side does not know").
 */
export type Door = "panel" | "python" | "agent" | "remembered" | "link";

/** One key refused, and why, in words a person or an agent can act on. */
export interface Refusal {
  readonly key: string;
  readonly reason: string;
}

export type Checked =
  | {
    readonly ok: true;
    /** The values as the schema parsed them: nested defaults filled in, ready to apply. */
    readonly values: Partial<Settings>;
    /** Keys this build does not know, as they arrived (only from the doors that keep them). */
    readonly unknown: Readonly<Record<string, unknown>>;
  }
  | { readonly ok: false; readonly refused: readonly Refusal[] };

const DOORS_THAT_KEEP_UNKNOWN: ReadonlySet<Door> = new Set(["link", "remembered"]);

const KNOWN: ReadonlySet<string> = new Set(SETTING_KEYS);

/** Whether this build declares the key. */
export function isSetting(key: string): key is keyof Settings {
  return KNOWN.has(key);
}

function described(issues: readonly z.core.$ZodIssue[]): string {
  return issues
    .map((issue) => (issue.path.length ? `${issue.path.join(".")}: ${issue.message}` : issue.message))
    .join("; ");
}

/** One value against its key's declaration. */
export function checkValue(key: string, value: unknown):
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly reason: string } {
  if (!isSetting(key)) return { ok: false, reason: "not a setting" };
  if (value === undefined) return { ok: false, reason: "no value given" };
  const read = SettingsSchema.shape[key].safeParse(value);
  return read.success ? { ok: true, value: read.data } : { ok: false, reason: described(read.error.issues) };
}

/** A partial record from any door: all of it applied, or none of it with every bad key named. */
export function check(record: unknown, door: Door): Checked {
  if (!record || typeof record !== "object" || Array.isArray(record)) {
    return { ok: false, refused: [{ key: "", reason: "settings must be given as an object of key and value" }] };
  }
  const values: Record<string, unknown> = {};
  const unknown: Record<string, unknown> = {};
  const refused: Refusal[] = [];
  for (const [key, value] of Object.entries(record)) {
    if (!isSetting(key)) {
      if (DOORS_THAT_KEEP_UNKNOWN.has(door)) unknown[key] = value;
      else refused.push({ key, reason: "not a setting" });
      continue;
    }
    const read = checkValue(key, value);
    if (read.ok) values[key] = read.value;
    else refused.push({ key, reason: read.reason });
  }
  if (refused.length) return { ok: false, refused };
  return { ok: true, values: values as Partial<Settings>, unknown };
}

/** The refusals as one line, the way an error or an agent's answer states them. */
export function refusalText(refused: readonly Refusal[]): string {
  return refused.map(({ key, reason }) => (key ? `${key}: ${reason}` : reason)).join("; ");
}
