/**
 * Which pieces of a fetched sequence the playhead needs, and which may go
 * (`stream.ts`), decided from where it stands and which way it plays, as a
 * video player buffers: what is under the playhead and just ahead of it is
 * asked for first and kept; what lies behind it and far from it goes first.
 */

export interface Aim {
  /** The frame the playhead stands on. */
  frame: number;
  /** Which way it plays: 1 forward, -1 back. */
  way: number;
  /** Frames in the run. */
  count: number;
  /** Whether playing past the last frame goes on from the first, so the run's head lies ahead of its tail. */
  loop?: boolean;
}

/**
 * The chunks the playhead needs, most urgent first: the one under it, the
 * ones its next step reads (`playback-buffer.ts` `mayMove`: one frame behind
 * and two past it, in the direction of play), the one two behind, then `ahead`
 * more in the direction of play: past the last chunk of a loop, from the
 * first. With the frame two past left out, a run of one frame a chunk whose
 * bound held four chunks never moved.
 */
export function chunksWanted(aim: Aim, span: number, ahead: number): number[] {
  const chunkOf = (frame: number) => Math.floor(Math.max(0, Math.min(aim.count - 1, frame)) / span);
  const under = chunkOf(aim.frame);
  const near = [aim.frame + aim.way, aim.frame + 2 * aim.way, aim.frame - aim.way, aim.frame - 2 * aim.way];
  const wanted = new Set([under, ...near.map(chunkOf)]);
  const chunks = Math.ceil(aim.count / span);
  for (let step = 1; step <= Math.min(ahead, aim.loop ? chunks - 1 : ahead); step += 1) {
    const index = under + step * aim.way;
    wanted.add(aim.loop ? ((index % chunks) + chunks) % chunks : index);
  }
  return [...wanted].filter((index) => index >= 0 && index * span < aim.count);
}

/** How many of `chunksWanted`'s first entries are the curve's: never left out to save room. */
export const CURVE_CHUNKS = 4;

/**
 * How far a piece spanning frames `first` to `last` lies from the playhead: 0
 * over it, the frames to it ahead, and behind it the frames back to it past
 * every piece ahead, so whatever lies behind goes before anything ahead. In a
 * loop everything lies ahead, what was just played farthest.
 */
export function remoteness(first: number, last: number, aim: Aim): number {
  if (aim.frame >= first && aim.frame <= last) return 0;
  if (aim.loop) {
    const forward = aim.way >= 0 ? first - aim.frame : aim.frame - last;
    return ((forward % aim.count) + aim.count) % aim.count;
  }
  const ahead = aim.way >= 0 ? first - aim.frame : aim.frame - last;
  return ahead > 0 ? ahead : aim.count + (aim.way >= 0 ? aim.frame - last : first - aim.frame);
}

/** Stretches of frames `[first, last]`, merged where they meet or overlap, in order. */
export function runsOf(spans: readonly (readonly [number, number])[]): [number, number][] {
  const runs: [number, number][] = [];
  for (const [first, last] of [...spans].sort((a, b) => a[0] - b[0])) {
    const previous = runs.at(-1);
    if (previous && previous[1] + 1 >= first) previous[1] = Math.max(previous[1], last);
    else runs.push([first, last]);
  }
  return runs;
}

/**
 * The frames a picture reading `frames` comes to next, with them: `ahead` past the last, in the direction of play,
 * from the first again past the end of a loop.
 */
export function onward(frames: readonly number[], way: number, aim: Aim, ahead: number): number[] {
  const list = [...frames];
  const last = frames[frames.length - 1] ?? aim.frame;
  for (let step = 1; step <= ahead; step += 1) {
    const frame = last + step * Math.sign(way || 1);
    if (frame >= 0 && frame < aim.count) list.push(frame);
    else if (aim.loop) list.push(((frame % aim.count) + aim.count) % aim.count);
  }
  return list.filter((frame, at) => list.indexOf(frame) === at);
}

/**
 * The frames exact, as runs: those whose chunk holds every group drawn in detail (`wanted`, null for all), and the
 * frames held alone that `exact` says are.
 */
export function exactRuns(
  chunks: Iterable<{ index: number; group: number; frames: number }>,
  singles: Iterable<number>,
  wanted: Uint8Array | null,
  groups: number,
  span: number,
  exact: (frame: number) => boolean,
): [number, number][] {
  const needed = wanted ? wanted.reduce((sum, on) => sum + on, 0) : groups;
  const counted = new Map<number, number>();
  const frames = new Map<number, number>();
  for (const { index, group, frames: length } of chunks) {
    if (wanted && !wanted[group]) continue;
    counted.set(index, (counted.get(index) ?? 0) + 1);
    frames.set(index, Math.min(frames.get(index) ?? Infinity, length));
  }
  for (const [index, held] of counted) if (held < needed) frames.delete(index);
  const spans: [number, number][] = [...frames].map(([index, length]) => [index * span, index * span + length - 1]);
  for (const frame of new Set(singles)) if (exact(frame)) spans.push([frame, frame]);
  return runsOf(spans);
}

/** The frames a piece's key (`chunk/…`, `frame/…`, `gaps/…`, `shifts/…`) spans, first and last. */
export function framesOf(key: string, span: number, block: number): [number, number] {
  const [kind, first, second] = key.split("/");
  if (kind === "chunk") return [Number(first) * span, Number(first) * span + span - 1];
  if (kind === "frame") return [Number(first), Number(first)];
  if (kind === "gaps") return [Number(first) * block, Number(first) * block + block - 1];
  const stride = block * 2 ** Number(first);
  return [Number(second) * stride, Number(second) * stride + stride - 1];
}
