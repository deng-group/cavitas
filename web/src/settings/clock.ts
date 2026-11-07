/**
 * The clock that orders a change against every other machine's (`spec/desktop/cloud-link.md`, "Many to many";
 * `spec/settings/component.md`, "Merging").
 *
 * A hybrid logical clock: the wall time in milliseconds, a counter for changes within one millisecond or behind a
 * clock that runs slow, and the peer that made the change to break the last tie. Two peers that have seen the same
 * changes order them the same way whatever order they arrived in, so "newest change wins" gives every peer one value.
 * A stamp never runs backwards on its own peer, and never behind a stamp that peer has received.
 */

/** When a change was made, and by which peer. Plain JSON, so it crosses the link and the agent channel as is. */
export interface Stamp {
  /** Wall time in milliseconds, or the newest seen if that is ahead of this machine's clock. */
  readonly t: number;
  /** Changes within one `t`, in order. */
  readonly c: number;
  /** The peer that made the change: its id, unique across the machines of one link. */
  readonly peer: string;
}

/** The newest stamp a peer has made or seen; `tick` and `receive` move it on. */
export interface Clock {
  readonly peer: string;
  last: Stamp;
}

export function clock(peer: string, now: number = Date.now()): Clock {
  return { peer, last: { t: now, c: 0, peer } };
}

/** Negative when `a` is older than `b`, positive when newer, zero only for the same stamp. */
export function compare(a: Stamp, b: Stamp): number {
  if (a.t !== b.t) return a.t - b.t;
  if (a.c !== b.c) return a.c - b.c;
  return a.peer < b.peer ? -1 : a.peer > b.peer ? 1 : 0;
}

export function newer(a: Stamp, b: Stamp): boolean {
  return compare(a, b) > 0;
}

/** A stamp for a change this peer makes now. */
export function tick(own: Clock, now: number = Date.now()): Stamp {
  const t = Math.max(own.last.t, now);
  const c = t === own.last.t ? own.last.c + 1 : 0;
  own.last = { t, c, peer: own.peer };
  return own.last;
}

/** Take in a stamp received from another peer, so this peer's next change is newer than it. */
export function receive(own: Clock, seen: Stamp, now: number = Date.now()): void {
  const t = Math.max(own.last.t, seen.t, now);
  const c = t === own.last.t && t === seen.t ? Math.max(own.last.c, seen.c) + 1
    : t === own.last.t ? own.last.c + 1
      : t === seen.t ? seen.c + 1
        : 0;
  own.last = { t, c, peer: own.peer };
}

/** A value with the stamp of the change that set it: what newest-change-wins keeps for one field. */
export interface Stamped<T> {
  readonly value: T;
  readonly at: Stamp;
  /** Who made the change: the side, and the person or the agent by name. */
  readonly by?: string;
}

/** Of two stamped values for one field, the one to keep. */
export function merge<T>(mine: Stamped<T> | undefined, theirs: Stamped<T>): Stamped<T> {
  return mine === undefined || newer(theirs.at, mine.at) ? theirs : mine;
}
