import { clock, merge, receive, tick, type Clock, type Stamped } from "./clock";
import { SettingsSchema, travels, type Settings } from "./schema";
import { check, isSetting, type Door, type Refusal } from "./validate";

/**
 * Who changed what, and newest-wins merging (`spec/settings/component.md`, "Who
 * changed what" and "Merging"; `spec/desktop/cloud-link.md`, "Many to many").
 *
 * The ledger keeps, for every setting that has been set, its value, who set it
 * and the stamp of the change, so an agent asking why a setting is what it is
 * gets an answer. Two changes to one setting resolve by the newer stamp (the
 * clock, then the peer id), wherever they met, so every peer reaches one value.
 * A key this build does not know is kept, passed on, and named as not applied.
 */

/** Who made a change: the side it was made on, and the person or the agent by name. */
export interface Author {
  /** The machine side: `mac`, a cloud host's name, or whatever names the peer to a person. */
  readonly side: string;
  /** The person or the agent, by name. */
  readonly who: string;
}

/**
 * One setting's value as the ledger holds it: a `Stamped` value (so `clock.ts`'s
 * `merge` decides between two), with its author spelled out. `by` is the same
 * author in one line, for whatever reads only a `Stamped`. Plain JSON.
 */
export interface SettingRecord<T = unknown> extends Stamped<T>, Author {
  readonly by: string;
}

/** The answer to "why is this setting what it is". */
export interface Why {
  readonly key: string;
  readonly value: unknown;
  /** `default` when nothing has set it here; `set` when a change did. */
  readonly source: "default" | "set";
  /** False for a key this build does not know: kept and passed on, never drawn. */
  readonly applied: boolean;
  readonly record?: SettingRecord;
}

export type SetResult =
  | {
    readonly ok: true;
    /** The values now in force for the keys that were set. */
    readonly applied: Partial<Settings>;
    /** The records of this change, keyed by setting, to hand to the link. */
    readonly records: Readonly<Record<string, SettingRecord>>;
  }
  | { readonly ok: false; readonly refused: readonly Refusal[] };

export interface MergeReport {
  /** Known keys whose value this merge changed, with the value now in force. */
  readonly applied: Partial<Settings>;
  /** Keys received but not applied here, and why: unknown to this build, or this machine's own. */
  readonly notApplied: readonly Refusal[];
  /** Set when the incoming values failed validation; nothing at all was taken. */
  readonly refused?: readonly Refusal[];
}

export function byline(author: Author): string {
  return `${author.who} on ${author.side}`;
}

const DEFAULTS: Readonly<Record<string, unknown>> = SettingsSchema.parse({});

function same(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

export class SettingsLedger {
  readonly clock: Clock;
  private readonly known = new Map<keyof Settings, SettingRecord>();
  private readonly foreign = new Map<string, SettingRecord>();

  constructor(peer: string, now: number = Date.now()) {
    this.clock = clock(peer, now);
  }

  /**
   * A change made on this side, through one of its doors. Validated whole:
   * every value applies under one new stamp, or none does and each bad key is
   * named. A key this build does not know is refused here, since a hand or an
   * agent that misspells a setting should be told.
   */
  set(changes: unknown, author: Author, door: Exclude<Door, "link">, now: number = Date.now()): SetResult {
    const checked = check(changes, door);
    if (!checked.ok) return checked;
    const at = tick(this.clock, now);
    const by = byline(author);
    const records: Record<string, SettingRecord> = {};
    for (const [key, value] of Object.entries(checked.values)) {
      const record: SettingRecord = { value, at, by, side: author.side, who: author.who };
      this.known.set(key as keyof Settings, record);
      records[key] = record;
    }
    // A remembered record may carry what a newer build wrote; it is kept like the link's.
    for (const [key, value] of Object.entries(checked.unknown)) {
      const record: SettingRecord = { value, at, by, side: author.side, who: author.who };
      this.foreign.set(key, record);
      records[key] = record;
    }
    return { ok: true, applied: checked.values, records };
  }

  /**
   * Records received from another peer over the link. The values of the keys
   * this build knows are validated together first, and if any is refused
   * nothing is taken. Then each key keeps the newer of its two records. A key
   * this build does not know is kept and passed on; a machine key is not
   * taken, because it belongs to the machine that sent it.
   */
  receive(incoming: Readonly<Record<string, SettingRecord>>, now: number = Date.now()): MergeReport {
    const notApplied: Refusal[] = [];
    const values: Record<string, unknown> = {};
    const refusedShape: Refusal[] = [];
    for (const [key, record] of Object.entries(incoming)) {
      if (!wellFormed(record)) {
        refusedShape.push({ key, reason: "not a stamped record (value, at {t, c, peer}, side, who)" });
        continue;
      }
      if (isSetting(key) && travels(key)) values[key] = record.value;
    }
    if (refusedShape.length) return { applied: {}, notApplied, refused: refusedShape };
    const checked = check(values, "link");
    if (!checked.ok) return { applied: {}, notApplied, refused: checked.refused };

    const applied: Record<string, unknown> = {};
    for (const [key, record] of Object.entries(incoming)) {
      receive(this.clock, record.at, now);
      if (!isSetting(key)) {
        this.foreign.set(key, merge(this.foreign.get(key), { ...record, by: record.by ?? byline(record) }) as SettingRecord);
        notApplied.push({ key, reason: "not a setting this build knows; kept and passed on" });
        continue;
      }
      if (!travels(key)) {
        notApplied.push({ key, reason: "stays with the machine it is set on" });
        continue;
      }
      const parsed: SettingRecord = { ...record, by: record.by ?? byline(record), value: (checked.values as Record<string, unknown>)[key] };
      const mine = this.known.get(key);
      const kept = merge(mine, parsed) as SettingRecord;
      if (kept === parsed) {
        this.known.set(key, parsed);
        if (!same(mine?.value ?? DEFAULTS[key], parsed.value)) applied[key] = parsed.value;
      }
    }
    return { applied: applied as Partial<Settings>, notApplied };
  }

  /** What crosses the link from here: every travelling key set here, and every unknown key, as recorded. */
  outgoing(): Record<string, SettingRecord> {
    const out: Record<string, SettingRecord> = {};
    for (const [key, record] of this.known) if (travels(key)) out[key] = record;
    for (const [key, record] of this.foreign) out[key] = record;
    return out;
  }

  /** The values set here, for the keys this build knows. */
  values(): Partial<Settings> {
    return Object.fromEntries([...this.known].map(([key, record]) => [key, record.value])) as Partial<Settings>;
  }

  /** Why a setting is what it is: its value, who set it and when, or that nobody has. */
  why(key: string): Why {
    const foreign = this.foreign.get(key);
    if (!isSetting(key)) {
      return foreign
        ? { key, value: foreign.value, source: "set", applied: false, record: foreign }
        : { key, value: undefined, source: "default", applied: false };
    }
    const record = this.known.get(key);
    return record
      ? { key, value: record.value, source: "set", applied: true, record }
      : { key, value: DEFAULTS[key], source: "default", applied: true };
  }

  /** The keys received that this build does not know, as they will be passed on. */
  unknownKeys(): string[] {
    return [...this.foreign.keys()];
  }
}

function wellFormed(record: unknown): record is SettingRecord {
  if (!record || typeof record !== "object") return false;
  const { at, side, who } = record as Partial<SettingRecord>;
  return (
    "value" in record &&
    !!at && typeof at === "object" &&
    Number.isFinite(at.t) && Number.isFinite(at.c) && typeof at.peer === "string" &&
    typeof side === "string" && typeof who === "string"
  );
}
