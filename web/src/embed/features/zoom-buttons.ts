/** Zoom as a − | + capsule in the top-right corner, a notch of the viewer's wheel (1.25) a press about the centre of the scene, because a host that zooms itself owns Ctrl and ⌘ scroll and the pinch. */
import { ZOOM_PER_NOTCH } from "../../viewer/controls-gestures";

import "../api";

const api = cavitasEmbed;
api.css("#z{position:absolute;top:20px;right:20px}");
const capsule = document.createElement("div");
capsule.id = "z";
capsule.className = "g c";
capsule.innerHTML = `<button aria-label="Zoom out">${api.icon("M5 12h14")}</button><button aria-label="Zoom in">${api.icon("M5 12h14M12 5v14")}</button>`;
document.body.appendChild(capsule);
[1 / ZOOM_PER_NOTCH, ZOOM_PER_NOTCH].forEach((factor, k) => {
  (capsule.children[k] as HTMLElement).onclick = () => {
    api.zoomAt(factor, api.w / 2, (api.h - api.bottom) / 2);
    api.draw();
  };
});
