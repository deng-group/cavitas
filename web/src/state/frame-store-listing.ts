/**
 * What the frame store keeps, as the Cache app lists it (`spec/panel/cache-tab.md`): every run, its size, the frames
 * it covers and when it was last used; and, apart from that, what the browser says the origin uses.
 *
 * A run open on this page is listed from what the page knows it found and wrote (`keptHere`), with no read of the
 * store, so it is in the list the moment the app opens. Every other run is read from the store, each on its own: one
 * whose record cannot be read is listed without it, never blanking the rest. The browser's estimate is asked for
 * apart, and never holds the list back.
 */

import { frameStore, keptHere, parseFile, RECORD, type RunRecord, type RunShape } from "./frame-store";
import type { StoreBackend, StoreEstimate } from "./frame-store-backends";

/** One run as the Cache app lists it. */
export interface RunEntry {
  folder: string;
  record: RunRecord | null;
  bytes: number;
  pieces: number;
  /** Frames with every group kept, and with only some; null without a record to say how many groups there are. */
  whole: number | null;
  part: number | null;
}

/** What a run's files hold: bytes, pieces, and frames covered by every group or by some. */
export function coverage(names: readonly string[], shape: RunShape | null): Omit<RunEntry, "folder" | "record"> {
  let bytes = 0;
  let pieces = 0;
  const groupsAt = shape ? new Uint32Array(shape.count) : null;
  const lone = new Map<number, number>();
  const chunks = new Map<number, number>();
  for (const name of names) {
    const piece = parseFile(name);
    if (!piece) continue;
    bytes += piece.bytes;
    pieces += 1;
    if (piece.kind === "chunk") chunks.set(piece.first, (chunks.get(piece.first) ?? 0) + 1);
    if (piece.kind === "frame") lone.set(piece.first, (lone.get(piece.first) ?? 0) + 1);
    if (piece.kind === "whole" && shape) lone.set(piece.first, shape.groups);
  }
  if (!shape || !groupsAt) return { bytes, pieces, whole: null, part: null };
  for (const [index, held] of chunks) {
    for (let frame = index * shape.span; frame < Math.min(shape.count, (index + 1) * shape.span); frame += 1) groupsAt[frame] = held;
  }
  for (const [frame, held] of lone) if (frame < shape.count) groupsAt[frame] = Math.max(groupsAt[frame], held);
  let whole = 0;
  let part = 0;
  for (const held of groupsAt) {
    if (held >= shape.groups) whole += 1;
    else if (held > 0) part += 1;
  }
  return { bytes, pieces, whole, part };
}

const newestFirst = (entries: RunEntry[]) => entries.sort((a, b) => (b.record?.used ?? 0) - (a.record?.used ?? 0));

/** The runs open on this page, at once, from what it knows it keeps. */
export function listHere(): RunEntry[] {
  return newestFirst(keptHere().map(({ folder, record, names }) => ({ folder, record, ...coverage(names, record) })));
}

/**
 * A run's record, or null. A record rewritten while it is read (the page touching it as it plays) fails the read
 * with `NotReadableError`, so it is read once more before it is given up.
 */
async function recordOf(backend: StoreBackend, folder: string): Promise<RunRecord | null> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const bytes = await backend.read(folder, RECORD);
      return bytes ? (JSON.parse(new TextDecoder().decode(bytes)) as RunRecord) : null;
    } catch {
      // Read again, or listed without it.
    }
  }
  return null;
}

/** Every run the store keeps, newest use first; null when the page keeps none. */
export async function listRuns(): Promise<RunEntry[] | null> {
  const backend = await frameStore();
  if (!backend) return null;
  const here = new Map(listHere().map((entry) => [entry.folder, entry]));
  const listed = await Promise.all(
    (await backend.runs()).map(async (folder): Promise<RunEntry | null> => {
      const known = here.get(folder);
      if (known) return known;
      try {
        const names = await backend.names(folder);
        const record = names.includes(RECORD) ? await recordOf(backend, folder) : null;
        return { folder, record, ...coverage(names, record) };
      } catch {
        return null;
      }
    }),
  );
  for (const entry of here.values()) if (!listed.some((made) => made?.folder === entry.folder)) listed.push(entry);
  return newestFirst(listed.filter((entry): entry is RunEntry => entry !== null));
}

/** What the origin uses and may use; `persist` first asks the browser to keep it. Null when the page keeps nothing. */
export async function storeEstimate(persist = false): Promise<StoreEstimate | null> {
  const backend = await frameStore();
  return backend ? backend.estimate(persist) : null;
}
