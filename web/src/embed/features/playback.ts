/**
 * A run's frames, played on the viewer's Catmull-Rom curve (`pathWeights`) with a plain cut at the loop's seam, under a bar along the foot: Play turning to Stop, ‹ › faint while it runs and at either end, the playhead laid flat (dark behind the grip, faint ahead, held to pause and let go to settle), and the frame's label.
 */
import { pathWeights } from "../../viewer/glide";

import "../api";

const api = cavitasEmbed;
const run = api.D.f!;
const frames: number[][] = [api.X.slice(0, api.base).flat()];
for (let k = 1; k < run.n; k++) {
  const frame: number[] = [];
  for (let i = 0; i < api.base; i++) {
    const code = api.E[i];
    for (let a = 0; a < 3; a++) frame.push(api.X[i][a] + run.o[code][a] + api.read(run.b[code][a]) * run.s[code][a]);
  }
  frames.push(frame);
}
api.bottom = 56;
api.css(
  "#m{position:absolute;left:20px;right:20px;bottom:20px;display:flex;align-items:center;gap:5px}" +
    "#t{position:relative;flex:1;height:36px;cursor:pointer;touch-action:none}#t i{position:absolute;left:18px;right:18px;top:13.5px;height:9px;border-radius:9px}" +
    "#t b{position:absolute;top:8px;width:26px;height:20px;margin-left:-13px;border-radius:9999px;background:#fff;border:1px solid rgba(0,0,0,.09);box-shadow:rgba(0,0,0,.14) 0 1px 2px;box-sizing:border-box}" +
    "#m span{height:36px;padding:0 14px;display:grid;place-items:center;box-sizing:border-box;white-space:nowrap;border:0;box-shadow:none}",
);
const bar = document.createElement("div");
bar.id = "m";
bar.innerHTML =
  `<div class="g c"><button aria-label="Play"></button></div><button aria-label="Previous frame">${api.icon("m15 18-6-6 6-6")}</button>` +
  `<button aria-label="Next frame">${api.icon("m9 18 6-6-6-6")}</button><div id="t" role="slider" aria-label="Frame" tabindex="0"><i></i><b></b></div><span class="g"></span>`;
document.body.appendChild(bar);
const [capsule, previous, next, track, label] = [...bar.children] as HTMLElement[];
const play = capsule.firstChild as HTMLButtonElement;
const [line, grip] = [...track.children] as HTMLElement[];
api.capsule = capsule;
const weights = new Float64Array(4);
let time = 0;
let last = 0;
let glide = 0;

api.before.push(() => {
  const n = run.n;
  const k = Math.min(Math.floor(time), n - 1);
  pathWeights(time - k, weights);
  const near = [k - 1, k, k + 1, k + 2].map((j) => frames[Math.max(0, Math.min(n - 1, j))]);
  for (let i = 0; i < api.base; i++) {
    for (let a = 0; a < 3; a++) {
      const j = 3 * i + a;
      api.X[i][a] = weights[0] * near[0][j] + weights[1] * near[1][j] + weights[2] * near[2][j] + weights[3] * near[3][j];
    }
  }
  api.copies.forEach((atom, i) => {
    for (let a = 0; a < 3; a++) api.X[api.base + i][a] = api.X0[api.base + i][a] + api.X[atom][a] - api.X0[atom][a];
  });
  const shown = Math.round(time);
  const share = (time / (n - 1)) * 100;
  grip.style.left = `calc(18px + (100% - 36px) * ${time / (n - 1)})`;
  line.style.background = `linear-gradient(90deg,#1d1d1f ${share}%,#eee ${share}%)`;
  label.textContent = run.l ? run.l[shown] : String(shown);
  track.setAttribute("aria-valuenow", String(shown));
  (previous as HTMLButtonElement).disabled = !!api.playing || shown <= 0;
  (next as HTMLButtonElement).disabled = !!api.playing || shown >= n - 1;
});

function tick(now: number): void {
  if (!api.playing) return;
  time += (Math.min(now - (last || now), 100) / 1e3) * run.r;
  last = now;
  if (time > run.n - 1) time = 0;
  api.draw();
  requestAnimationFrame(tick);
}
api.toggle = () => {
  api.playing = !api.playing;
  last = 0;
  play.innerHTML = api.icon(api.playing ? "M6 6h12v12H6z" : "M7 4.5v15l12.5-7.5z", 18, true);
  play.setAttribute("aria-label", api.playing ? "Stop" : "Play");
  if (api.playing) requestAnimationFrame(tick);
  api.draw();
};
api.stepBy = (by) => {
  const to = Math.max(0, Math.min(run.n - 1, Math.round(time) + by));
  const from = time;
  const started = performance.now();
  const id = ++glide;
  const go = (now: number) => {
    if (id !== glide) return;
    const u = Math.min((now - started) / 250, 1);
    time = from + (to - from) * u * u * (3 - 2 * u);
    api.draw();
    if (u < 1) requestAnimationFrame(go);
  };
  go(started);
};
let held = false;
function scrub(event: PointerEvent): void {
  const box = track.getBoundingClientRect();
  time = Math.max(0, Math.min(1, (event.clientX - box.left - 18) / (box.width - 36))) * (run.n - 1);
  glide++;
  api.draw();
}
play.onclick = api.toggle;
previous.onclick = () => api.stepBy!(-1);
next.onclick = () => api.stepBy!(1);
track.setAttribute("aria-valuemax", String(run.n - 1));
track.onpointerdown = (event) => {
  held = !!api.playing;
  api.playing = false;
  track.setPointerCapture(event.pointerId);
  scrub(event);
};
track.onpointermove = (event) => {
  if (track.hasPointerCapture(event.pointerId)) scrub(event);
};
track.onpointerup = () => {
  if (held) {
    api.playing = false;
    api.toggle!();
  } else api.stepBy!(0);
};
track.onkeydown = (event) => {
  const by = ({ ArrowLeft: -1, ArrowRight: 1 } as Record<string, number>)[event.key];
  if (by && !api.playing) {
    api.stepBy!(by);
    event.preventDefault();
  }
};
api.playing = !run.a;
api.toggle();
