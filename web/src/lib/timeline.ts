/**
 * When this document reached each point on the way to a picture somebody can use.
 *
 * `opened` is when the browser made the document, `bundle` when the
 * application had been parsed and began to run, `scene` when the first scene
 * was built, `draw` when its first picture was drawn, and `panel` when the
 * panel and its button were mounted. Each is epoch milliseconds, so marks
 * taken in a split page's panes, each with its own clock, line up on the
 * page's.
 */
export const MARKS = ["opened", "bundle", "scene", "draw", "panel"] as const;
export type Mark = (typeof MARKS)[number];
export type Marks = Partial<Record<Mark, number>>;

/** A mark only counts once the one it stands on is in: a draw before the scene is built is of nothing. */
const AFTER: Partial<Record<Mark, Mark>> = { draw: "scene" };

const marks: Marks = { opened: performance.timeOrigin };
const listeners = new Set<(marks: Marks) => void>();

export function mark(name: Mark): void {
  const after = AFTER[name];
  if (marks[name] !== undefined || (after && marks[after] === undefined)) return;
  marks[name] = performance.timeOrigin + performance.now();
  for (const listener of listeners) listener(marks);
}

export function marksTaken(): Marks {
  return { ...marks };
}

export function complete(taken: Marks): boolean {
  return MARKS.every((name) => taken[name] !== undefined);
}

/** Call `listener` once `name` is marked, at once if it already is. */
export function whenMarked(name: Mark, listener: () => void): () => void {
  if (marks[name] !== undefined) {
    listener();
    return () => {};
  }
  const heard = () => {
    if (marks[name] === undefined) return;
    listeners.delete(heard);
    listener();
  };
  listeners.add(heard);
  return () => listeners.delete(heard);
}

/** Call `listener` once every mark is in, at once if they already are. */
export function whenComplete(listener: (marks: Marks) => void): () => void {
  if (complete(marks)) { listener(marksTaken()); return () => {}; }
  const heard = () => {
    if (!complete(marks)) return;
    listeners.delete(heard);
    listener(marksTaken());
  };
  listeners.add(heard);
  return () => { listeners.delete(heard); };
}

export interface TimelineRow {
  pane: number | null;
  title: string;
  /** Milliseconds from the page's own opening. */
  opened: number;
  bundle: number;
  scene: number;
  draw: number;
  panel: number;
}

/** One document's marks as a row, in milliseconds from `origin`. */
export function timelineRow(pane: number | null, title: string, taken: Marks, origin = performance.timeOrigin): TimelineRow {
  const at = (name: Mark) => Math.round((taken[name] ?? Number.NaN) - origin);
  return { pane, title, opened: at("opened"), bundle: at("bundle"), scene: at("scene"), draw: at("draw"), panel: at("panel") };
}

/** Said once, when a page's rows are all in. */
export function printTimeline(rows: readonly TimelineRow[]): void {
  console.info(`cavitas: startup, ms from the page opening\n${rows
    .map((row) => `${row.title}: opened ${row.opened}, bundle ${row.bundle}, scene ${row.scene}, draw ${row.draw}, panel ${row.panel}`)
    .join("\n")}`);
}
