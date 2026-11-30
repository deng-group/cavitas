/**
 * The device profile (`spec/rendering/device-profile.md`): how this machine draws points fastest, measured once on
 * generated scenes by the device test (`points/device-test.ts`) and looked up by every frame. A profile changes speed
 * only: a batch or a writer regroups the same work, so the picture is the same whatever it says.
 */
import { htmlBoot } from "../../state/html-boot";
import type { CostRange } from "./cost-policy";

export type Writer = "direct" | "guarded" | "local";
export const WRITERS: readonly Writer[] = ["direct", "guarded", "local"];
export type ViewKind = "ortho:whole" | "ortho:cut" | "perspective:whole" | "perspective:cut";
export const VIEW_KINDS: readonly ViewKind[] = ["ortho:whole", "ortho:cut", "perspective:whole", "perspective:cut"];

/** How a frame's points are laid into workgroups: tiles a workgroup, and how a pixel's word is written. */
export interface Layout {
  readonly batch: number;
  readonly writer: Writer;
}

export interface ProfileEntry extends Layout {
  readonly view: ViewKind;
  /** Mean points a nonempty tile of the generated scene. */
  readonly fill: number;
  /** The points pass's milliseconds behind the choice: each batch's, then each writer's at the chosen batch. */
  readonly batches: Readonly<Record<string, CostRange>>;
  readonly writers: Readonly<Record<string, CostRange>>;
}

export interface DeviceProfile {
  readonly version: 1;
  readonly device: string;
  readonly measured: string;
  readonly entries: readonly ProfileEntry[];
  /** What the shared effects stage may spend here (`gpu/screen-effects-view.ts` `effectsBudgetOf`); absent: its default. */
  readonly effects?: { readonly aoSlices?: number; readonly aoSteps?: number };
  /** The engine's size bin here (`gpu/splat-engine.ts` `engineSplatPixelsOf`): the radius, in device pixels, it splats at; absent: its default. */
  readonly splat?: { readonly pixels?: number };
}

/** The fields of `GPUAdapterInfo` a profile is keyed by. */
export interface AdapterFields {
  readonly vendor?: string;
  readonly architecture?: string;
  readonly description?: string;
}

/** The browser's name and major version, from its user agent. */
export function browserOf(agent: string): string {
  for (const [pattern, name] of [[/Edg\/(\d+)/, "Edge"], [/Firefox\/(\d+)/, "Firefox"], [/Chrome\/(\d+)/, "Chrome"],
    [/Version\/(\d+).*Safari/, "Safari"]] as const) {
    const found = pattern.exec(agent);
    if (found) return `${name} ${found[1]}`;
  }
  return "unknown browser";
}

/** One machine's key: its adapter's vendor, architecture and description, and the browser drawing on it. */
export function deviceKey(adapter: AdapterFields | undefined, agent = globalThis.navigator?.userAgent ?? ""): string {
  return [adapter?.vendor, adapter?.architecture, adapter?.description, browserOf(agent)].map((part) => part || "-").join(" | ");
}

const STORAGE_KEY = "cavitas:devices";
const known = new Map<string, DeviceProfile>();

const isProfile = (value: unknown): value is DeviceProfile => {
  const profile = value as DeviceProfile | null;
  return Boolean(profile && profile.version === 1 && typeof profile.device === "string" && Array.isArray(profile.entries) &&
    profile.entries.every((entry) => VIEW_KINDS.includes(entry.view) && entry.fill > 0 && WRITERS.includes(entry.writer) &&
      Number.isInteger(entry.batch) && entry.batch >= 1 && entry.batch <= 64 && (entry.batch & (entry.batch - 1)) === 0));
};

const take = (profiles: unknown): void => {
  for (const profile of Object.values((profiles ?? {}) as Record<string, unknown>)) if (isProfile(profile)) known.set(profile.device, profile);
};

/** The profiles a page starts with: this browser's copy, then those Python carries, which win. */
take((() => {
  try {
    return JSON.parse(globalThis.localStorage?.getItem(STORAGE_KEY) ?? "{}");
  } catch {
    return {};
  }
})());
take(htmlBoot("__CAVITAS_DEVICES__"));

export const profileOf = (device: string): DeviceProfile | null => known.get(device) ?? null;

/** Keep `profile` for this page and in this browser's storage; Python's copy is the caller's to send. */
export function keepProfile(profile: DeviceProfile): void {
  known.set(profile.device, profile);
  try {
    const stored = JSON.parse(globalThis.localStorage?.getItem(STORAGE_KEY) ?? "{}") as Record<string, unknown>;
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify({ ...stored, [profile.device]: profile }));
  } catch {
    // A notebook frame has no storage of its own; the profile reaches it through Python.
  }
}

/** The layout measured for `view` at the measured fill nearest `fill`; null with no profile or no entry for the view. */
export function layoutFor(profile: DeviceProfile | null, view: ViewKind, fill: number): Layout | null {
  let best: ProfileEntry | null = null;
  for (const entry of profile?.entries ?? []) {
    if (entry.view !== view) continue;
    if (!best || Math.abs(Math.log(entry.fill / fill)) < Math.abs(Math.log(best.fill / fill))) best = entry;
  }
  return best && { batch: best.batch, writer: best.writer };
}
