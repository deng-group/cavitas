/** Arrays whose first axis is the run's frames, read one frame at a time as the playhead nears it. Contract: spec/engine/layers.md, Arrays. */
import type { LayerContext } from "./binding";
import { decoded, isTyped, refuse, sizeOf, type Numeric, type Resource } from "./resources";
import type { LayerDescription } from "./schema";

type Framed = Extract<LayerDescription["time"], { mode: "perFrame" }> & { data: any };
export const isFramed = (time: LayerDescription["time"]): time is Framed => time.mode === "perFrame" && time.data !== undefined;

/** Labels' entries, a list a frame. */
const isTexts = (value: unknown): value is object[][] => Array.isArray(value) && Array.isArray(value[0]);
const isColumn = (value: any): boolean => typeof value === "function" || Boolean(value?.frames);
/** `data` with `read` in place of every column that holds the run's frames. */
export function mapped(value: any, read: (column: any, path: string) => unknown, path = "time.data"): any {
  if (isColumn(value)) return read(value, path);
  if (!value || typeof value !== "object" || isTyped(value) || Array.isArray(value) && typeof value[0] === "number") return value;
  if (Array.isArray(value)) return value.map((entry, index) => mapped(entry, read, `${path}.${index}`));
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, mapped(entry, read, `${path}.${key}`)]));
}

/** The resources of `data` read a frame at a time. */
export function framedNames(data: unknown): Set<string> {
  const names = new Set<string>();
  mapped(data, column => { if (column.frames?.resource) names.add(column.frames.resource); });
  return names;
}
const cuts = new WeakMap<object, Numeric[]>();
/** Frame `frame` of an array that holds `count` of them: the same view every time, so what was sent of it to the card is known again. */
function cutOf(values: Numeric, frame: number, count: number, path: string): Numeric {
  const size = values.length / count;
  if (!Number.isInteger(size)) refuse(path, `the values of ${count} frames`, `${values.length} numbers, which ${count} does not divide`);
  let held = cuts.get(values);
  if (held?.length !== count) cuts.set(values, held = new Array<Numeric>(count));
  return held[frame] ??= isTyped(values) ? values.subarray(frame * size, (frame + 1) * size) : values.slice(frame * size, (frame + 1) * size);
}
/** What is here now, or on its way. */
type Soon<T> = T | Promise<T>;
const isLate = <T>(value: Soon<T>): value is Promise<T> => typeof (value as Promise<T> | null)?.then === "function";
export const once = <T, Made>(value: Soon<T>, make: (value: T) => Made): Soon<Made> => (isLate(value) ? value.then(make) : make(value));
export type ColumnReader = (column: any, path: string, frame: number, signal: AbortSignal) => Soon<Numeric>;
/** What reads one frame of an array that holds the run's: a function, an array in place, or a named resource. */
export function columnReader(resources: Record<string, Resource> | undefined, held: ReadonlyMap<string, Numeric>, context: LayerContext): ColumnReader {
  return (column, path, frame, signal) => {
    if (typeof column === "function") return column(frame) as Soon<Numeric>;
    if (isTexts(column.frames)) {
      if (column.frames.length !== context.frames) refuse(path, `the texts of ${context.frames} frames`, column.frames.length);
      return column.frames[frame] as unknown as Numeric;
    }
    if (isTyped(column.frames) || Array.isArray(column.frames)) return cutOf(column.frames, frame, context.frames, path);
    const id = column.frames.resource as string, resource = resources?.[id] ?? refuse(path, "an existing resource id");
    if (resource.shape[0] !== context.frames) refuse(`resources.${id}.shape`, `${context.frames} frames on its first axis`, resource.shape[0]);
    if (resource.encoding === "source") {
      return (context.source ?? refuse(`resources.${id}`, "a Source serving this layer resource")).read({ kind: "layer", id: `${resource.key}/${frame}` }, signal)
        .then(bytes => decoded(new Uint8Array(bytes), resource.dtype, sizeOf(resource.shape.slice(1)), `resources.${id}`));
    }
    return cutOf(held.get(id)!, frame, context.frames, path);
  };
}
/** What reads frame `frame` of `data`: the payload with that frame's values in each of its columns, at once where all of them are here. */
export const payloadAt = (data: unknown, read: ColumnReader) => (frame: number, signal: AbortSignal): Soon<any> => {
  const late: Promise<unknown>[] = [], values = new Map<any, Numeric>();
  mapped(data, (column, path) => {
    const coming = once(read(column, path, frame, signal), numbers => { values.set(column, numbers); });
    if (isLate(coming)) late.push(coming);
  });
  const whole = () => mapped(data, column => values.get(column));
  return late.length ? Promise.all(late).then(whole) : whole();
};
/** `data` with every frame of each column that is read live joined into one array, ready to be written. */
export async function gathered(data: unknown, resources: Record<string, Resource> | undefined, held: ReadonlyMap<string, Numeric>, context: LayerContext, signal: AbortSignal): Promise<any> {
  const read = columnReader(resources, held, context), joined = new Map<any, unknown>(), columns: [any, string][] = [];
  mapped(data, (column, path) => { columns.push([column, path]); });
  for (const [column, path] of columns) {
    if (typeof column !== "function" && resources?.[column.frames.resource]?.encoding !== "source") { joined.set(column, column); continue; }
    const frames: Numeric[] = [];
    for (let frame = 0; frame < context.frames; frame++) frames.push(await read(column, path, frame, signal));
    if (path.endsWith(".entries")) { joined.set(column, { frames }); continue; }
    const values = new Float64Array(frames.reduce((sum, one) => sum + one.length, 0));
    frames.reduce((at, one) => { values.set(one, at); return at + one.length; }, 0);
    joined.set(column, { frames: values });
  }
  return mapped(data, column => joined.get(column));
}

/** Frames kept once read, in bytes; past it the ones farthest from the playhead go. */
const KEPT_BYTES = 256 * 2 ** 20;
/** Frames read ahead of the playhead, the way it is moving. */
const AHEAD = 3;
/** Every frame of a layer that has been read, and the reading of the ones the playhead nears. */
export class FrameFeed<Frame> {
  readonly frames: (Frame | null)[];
  private readonly reading = new Map<number, AbortController>();
  private readonly bytes = new Map<number, number>();
  private readonly refused = new Set<number>();
  private near = 0;
  private way = 1;
  /** Whether a frame has ever been on its way: until then each is read where it is asked for. */
  private late = false;
  /** The frame a playing run waits for, if it does. */
  private awaited = -1;
  constructor(count: number, private readonly load: (frame: number, signal: AbortSignal) => Soon<Frame>, private readonly signal: AbortSignal,
    private readonly arrived: () => void, private readonly failed: (error: unknown) => void = () => {}) {
    this.frames = new Array<Frame | null>(count).fill(null);
  }
  async read(frame: number): Promise<Frame> {
    const coming = this.load(frame, this.signal); this.late ||= isLate(coming);
    const made = await coming;
    this.bytes.set(frame, weigh(made)); return made;
  }
  /** Whether frame `frame`, and with `ahead` those after it that are read before the playhead comes to them, can be drawn: read, or refused for good. */
  has(frame: number, ahead: boolean): boolean {
    return (ahead ? this.around(frame) : [frame]).every(one => {
      if (this.frames[one] || this.refused.has(one)) return true;
      if (this.late) { this.awaited = one; if (!this.reading.has(one)) this.fetch(one); return false; }
      this.fetch(one); return !this.late;
    });
  }
  /** The frames read while the playhead stands at `at`. */
  private around(at: number): number[] {
    const count = this.frames.length;
    return [at, at + 1, ...Array.from({ length: AHEAD }, (_, step) => at + (this.way > 0 ? step + 2 : -step - 1))]
      .map(frame => (frame + count) % count).filter((frame, index, all) => all.indexOf(frame) === index);
  }
  want(time: number): void {
    const count = this.frames.length, at = Math.max(0, Math.min(count - 1, Math.floor(time)));
    if (at !== this.near) this.way = Math.abs(at - this.near) === count - 1 ? this.way : at > this.near ? 1 : -1;
    this.near = at;
    const wanted = this.around(at);
    for (const [frame, stop] of this.reading) if (!wanted.includes(frame) && frame !== this.awaited) { stop.abort(); this.reading.delete(frame); }
    for (const frame of wanted) if (!this.frames[frame] && !this.reading.has(frame) && !this.refused.has(frame)) this.fetch(frame);
  }
  private fetch(frame: number): void {
    const stop = new AbortController(), abort = () => stop.abort();
    const keep = (made: Frame) => { this.frames[frame] = made; this.bytes.set(frame, weigh(made)); this.makeRoom(); };
    const refuse = (error: unknown) => { if (!stop.signal.aborted) { this.refused.add(frame); this.failed(error); } };
    let coming: Soon<Frame>;
    try { coming = this.load(frame, stop.signal); } catch (error) { queueMicrotask(() => refuse(error)); this.refused.add(frame); return; }
    if (!isLate(coming)) { keep(coming); return; }
    this.late = true;
    this.reading.set(frame, stop); this.signal.addEventListener("abort", abort, { once: true });
    // Kept though the playhead has moved on: a frame slower to read than to play would otherwise be read for nothing on every pass.
    void coming.then(made => { if (!this.signal.aborted) { keep(made); this.arrived(); } }).catch(refuse).finally(() => {
      this.signal.removeEventListener("abort", abort);
      if (this.reading.get(frame) === stop) this.reading.delete(frame);
    });
  }
  private makeRoom(): void {
    let held = 0;
    for (const size of this.bytes.values()) held += size;
    const farthest = [...this.bytes.keys()].sort((a, b) => Math.abs(b - this.near) - Math.abs(a - this.near));
    for (const frame of farthest) {
      if (held <= KEPT_BYTES || Math.abs(frame - this.near) <= AHEAD) return;
      held -= this.bytes.get(frame)!; this.bytes.delete(frame); this.frames[frame] = null;
    }
  }
}
/** The bytes of the arrays a value holds. */
export function weigh(value: unknown): number {
  if (isTyped(value)) return value.byteLength;
  if (!value || typeof value !== "object" || Array.isArray(value) && typeof value[0] === "number") return 0;
  return Object.values(value).reduce((sum: number, entry) => sum + weigh(entry), 0);
}
