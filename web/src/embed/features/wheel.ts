/**
 * The viewer's wheel at its defaults (`panel/interaction.md`, `panel/shortcuts.md`): in a frame a plain scroll is left to the page until the scene is clicked and pans after; Alt (⌥) scroll steps the fog; Ctrl (⌘) scroll and a pinch zoom about the pointer on a page of their own and are left to the page around a frame, which zooms itself.
 */
import { FOG_MAX, FOG_STEP } from "../../settings/constants";
import { MAX_NOTCHES, ZOOM_PER_NOTCH } from "../../viewer/controls-gestures";
import { NOTCH, wheelPixels, wheelReader } from "../../viewer/wheel";

import "../api";

const api = cavitasEmbed;
const readWheel = wheelReader(undefined, api.framed);
const bindings = {
  plain: "auto",
  reading: "auto",
  ctrl: "zoom",
  alt: "fog",
} as const;
api.cv.addEventListener(
  "wheel",
  (event) => {
    const action = readWheel(event, bindings, document.activeElement === api.cv);
    if (action === "page" || (action === "zoom" && api.framed)) return;
    event.preventDefault();
    api.cv.focus({ preventScroll: true });
    const pixels = wheelPixels(event);
    if (action === "fog") api.fog = Math.max(0, Math.min(FOG_MAX, api.fog - (pixels.y / NOTCH) * FOG_STEP));
    else if (action === "pan") api.O = [api.O[0] - pixels.x, api.O[1] - pixels.y];
    else api.zoomAt(ZOOM_PER_NOTCH ** -Math.max(-MAX_NOTCHES, Math.min(MAX_NOTCHES, pixels.y / NOTCH)), event.offsetX, event.offsetY);
    api.draw();
  },
  { passive: false },
);
