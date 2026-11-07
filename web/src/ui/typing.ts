/**
 * Whether a key is going into a field somebody is typing in.
 *
 * Read off the composed path, not `event.target`: a pane draws inside a shadow
 * root, and a listener on the window sees the event retargeted to the shadow
 * host, so `target.closest("input")` finds nothing and the page's own keys
 * (space to play, `l` for the list, the arrows) were taken from the settings
 * search and every other field in a pane.
 */
export function typing(event: Pick<Event, "composedPath">): boolean {
  const origin = event.composedPath()[0] as { closest?(selector: string): unknown } | undefined;
  return !!origin?.closest?.("input, textarea, select, [contenteditable]");
}
