/**
 * A viewer that opens out of sight is not drawn until it is first seen.
 *
 * Run All opens every cell of a notebook at once, and every viewer building its
 * scene at once is work on the one thread the viewers on screen are turning on.
 * So a page waits to draw anything until its document is first on the
 * top-level viewport — which an observer in a frame reports through every frame
 * and scroller above it — or until something asks for it by name: a script
 * driving `window.cavitas`, which is also how an export from Python drives it.
 * Once started, it stays started.
 */

let pending: (() => void) | null = null;

/** Run `begin` once this document is first seen, or once `startNow` is called. */
export function startWhenSeen(begin: () => void): void {
  let observer: IntersectionObserver | null = null;
  const start = () => {
    pending = null;
    observer?.disconnect();
    begin();
  };
  if (typeof IntersectionObserver === "undefined" || window.parent === window) {
    start();
    return;
  }
  pending = start;
  observer = new IntersectionObserver((entries) => {
    if (entries.some((entry) => entry.isIntersecting)) pending?.();
  });
  observer.observe(document.documentElement);
}

/** Start now, if this page is still waiting to be seen. */
export function startNow(): void {
  pending?.();
}

/** Whether this page has started drawing. */
export function started(): boolean {
  return pending === null;
}
