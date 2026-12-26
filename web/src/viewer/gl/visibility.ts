/**
 * A viewer's hold on its WebGL context, kept only while it can be seen.
 *
 * A browser keeps sixteen live contexts in a process and takes the oldest away
 * for the seventeenth, and a notebook is one context a cell, one a pane for a
 * split — a notebook of a few splits is past the cap by itself. What it takes
 * away first is what was made first: the viewers at the top of the notebook,
 * the ones on screen. A notebook shows two or three cells at a time, so a
 * viewer scrolled away gives its context back and asks for it again when it
 * returns; the ones on screen are then the ones that hold one.
 *
 * Seen means on the top-level viewport, which is what an observer in a frame
 * with no root of its own reports, through every frame and scroller above it.
 * A margin would bring the context back before the viewer is on screen, but a
 * frame of another origin — which a notebook's sandbox makes every cell — is
 * given none, so the delay does the work instead: a viewer scrolled past and
 * back within it keeps its context.
 *
 * A context the browser takes away anyway — another notebook, another tab, a
 * page opened past the cap before its viewers were scrolled away — is never
 * handed back on its own, even when slots free. One taken while seen is asked
 * for again at once, and one taken out of sight when next seen; asking takes
 * the oldest context, which is one of the viewers not on screen. Asked again
 * within `AWAY` of the last ask, it waits out the rest, so two viewers on
 * screen past the cap take turns rather than taking it from each other every
 * frame.
 */

import type { WebGLRenderer } from "three";

/** How long a viewer is out of sight before it gives its context back. */
const AWAY = 3000;

/**
 * Keep `renderer` able to ask for its context back. The browser gives out the
 * extension that asks only while the context is live, three fetches it only
 * when first asked, and a restored renderer starts a new cache of extensions.
 */
export function keepRestorable(renderer: WebGLRenderer): void {
  renderer.extensions.get("WEBGL_lose_context");
  renderer.domElement.addEventListener("webglcontextrestored", () => renderer.extensions.get("WEBGL_lose_context"));
}

export interface Hold {
  /** Give the context back. */
  release(): void;
  /** Ask for it again. */
  reclaim(): void;
}

export interface Holding {
  /** The context came back; one that comes back out of sight is given away again. */
  restored(): void;
  /** The context was lost: given back here, or taken by the browser. */
  lost(): void;
  stop(): void;
}

/** Hold a context while `element` can be seen, or always with `kept`: one the browser takes is then still asked for again. */
export function holdWhileSeen(element: Element, hold: Hold, kept = false): Holding {
  if (typeof IntersectionObserver === "undefined") return { restored() {}, lost() {}, stop() {} };
  let released = false;
  let stopped = false;
  let seen = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let askedAt = -Infinity;
  const askAgain = () => {
    timer = undefined;
    if (!released || !seen) return;
    released = false;
    askedAt = performance.now();
    hold.reclaim();
  };
  const release = () => {
    timer = undefined;
    if (kept || released || seen) return;
    released = true;
    hold.release();
  };
  let first = true;
  const observer = new IntersectionObserver((entries) => {
    const entry = entries.at(-1);
    if (!entry) return;
    seen = entry.isIntersecting;
    if (seen) {
      clearTimeout(timer);
      timer = undefined;
      if (released) {
        released = false;
        hold.reclaim();
      }
    } else if (first) {
      // Opened out of sight, as most of a notebook's cells are under Run All:
      // its context is handed straight back, before the next cell asks for one.
      release();
    } else if (timer === undefined) {
      timer = setTimeout(release, AWAY);
    }
    first = false;
  });
  observer.observe(element);
  return {
    restored() {
      if (!seen && !first) {
        released = false;
        release();
      }
    },
    lost() {
      // A viewer closed gives its context up, and hears of the loss only afterwards.
      if (stopped || released) return;
      released = true;
      if (!seen) return;
      clearTimeout(timer);
      timer = setTimeout(askAgain, Math.max(0, askedAt + AWAY - performance.now()));
    },
    stop() {
      stopped = true;
      observer.disconnect();
      clearTimeout(timer);
    },
  };
}
