/** Pan as the viewer does: a right drag, or ⌃ drag on a Mac, moves the scene with the pointer. */
import { panClick } from "../../lib/platform";

import "../api";

const api = cavitasEmbed;
api.press.push((event) => {
  if (event.pointerType !== "mouse" || (event.button === 0 && !panClick(event))) return null;
  let x = event.offsetX;
  let y = event.offsetY;
  return {
    move(next) {
      api.O = [api.O[0] + next.offsetX - x, api.O[1] + next.offsetY - y];
      x = next.offsetX;
      y = next.offsetY;
    },
  };
});
