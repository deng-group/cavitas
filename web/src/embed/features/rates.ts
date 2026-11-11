/** The rate caret on the Play capsule, opening an opaque card with the viewer's rate presets and a typeable rate in frames a second. */
import { RATE_PRESETS } from "../../settings/constants";

import "../api";

const api = cavitasEmbed;
const run = api.D.f!;
api.css(
  "#k{position:absolute;bottom:46px;left:0;display:none;gap:4px;padding:6px;background:#fff;border:1px solid rgba(0,0,0,.09);border-radius:12px;box-shadow:rgba(0,0,0,.06) 0 16px 48px -12px}" +
    "#k button{width:auto;height:28px;padding:0 10px;box-shadow:none;border-color:transparent;background:none}#k button.on{border-color:rgba(0,0,0,.2)}" +
    "#k input{width:52px;font:12px ui-monospace,monospace;border:1px solid rgba(0,0,0,.12);border-radius:9999px;padding:0 8px}",
);
const caret = document.createElement("button");
caret.setAttribute("aria-label", "Rate");
caret.innerHTML = api.icon("m6 9 6 6 6-6", 16);
api.capsule!.appendChild(caret);
const card = document.createElement("div");
card.id = "k";
api.capsule!.parentElement!.appendChild(card);
function fill(): void {
  card.innerHTML =
    RATE_PRESETS.map((rate) => `<button class="${rate === run.r ? "on" : ""}">${rate}</button>`).join("") +
    `<input type="number" min="0.5" max="60" step="any" value="${run.r}" aria-label="Frames a second">`;
}
card.onclick = (event) => {
  const press = event.target as HTMLElement;
  if (press.tagName !== "BUTTON") return;
  run.r = +press.textContent!;
  fill();
};
card.oninput = (event) => {
  const rate = +(event.target as HTMLInputElement).value;
  if (rate > 0) run.r = rate;
};
caret.onclick = () => {
  fill();
  card.style.display = card.style.display === "flex" ? "none" : "flex";
};
api.press.push(() => {
  card.style.display = "none";
  return null;
});
