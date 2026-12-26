import { flushSync } from "react-dom";
import type { Root } from "react-dom/client";

/**
 * Unmount a root and leave React nothing of what it drew. React keeps the last root it worked on, with the elements
 * that root drew before its last update, and any state a clean-up set, until something else renders: a page that closed
 * its only viewer held the whole scene. Emptied first, the root it keeps drew nothing.
 */
export function closeRoot(root: Root): void {
  flushSync(() => root.render(null));
  root.unmount();
}
