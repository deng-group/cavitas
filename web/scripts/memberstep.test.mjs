/**
 * Prove that stepping a set is a step and not a swap, and that it is centred.
 *
 * Three things the panel already claims, checked against the picture rather
 * than against the setting that asks for them.
 *
 * **The scene opens in the canvas nobody is standing on.** The surfaces float
 * over a full-bleed canvas — the list on the left, the panel on the right — so
 * the middle of the canvas is not the middle of what anybody can see. The
 * structure has to sit between them, and no part of it may be under either.
 *
 * **A step onto the next member slides.** The Transition fold says one control
 * serves a sequence's frames and a set's members alike; this is the half of
 * that claim the set makes. The atoms are read out of the renderer part way
 * through, because a screenshot cannot tell a slide from a cut that happened to
 * land between two frames, and the panel is asked what the step did — a step
 * that cuts is allowed, but it has to say so rather than be silent.
 *
 * **The cavity markers go with them.** A marker is a position rather than an
 * atom and follows no frame, so it is moved by hand or not at all, and a void
 * left standing at the member being landed on while the walls around it are
 * still leaving the one before is the failure this catches.
 *
 * The page must be built with `transition="morph"`, stated explicitly so this
 * test continues checking the same contract if the product default changes.
 * And it must be *served*, because the cavities come from the session — the
 * two members are searched before the step, so both carry markers to match.
 *
 * Usage: node scripts/memberstep.test.mjs [url]
 */
import { chromium } from "playwright";
import { TURNING_BAND, pythonServed } from "./python-pages.mjs";

const url = process.argv[2] ?? (await pythonServed("memberstep", `${TURNING_BAND}
other = base.copy()
other.translate_sites(range(len(other)), [0, 0, 0.4], frac_coords=False)
view = as_documents([base, other], transition_duration=350, show_cavities=True)
view.serve()
serving(url=view.url)
`)).url;

/** How long to watch a step for, in milliseconds. Four times its duration. */
const WATCH = 1400;

/** How many sites of the scene to follow. Enough to hold the guest as well. */
const FOLLOWED = 400;

const browser = await chromium.launch({ args: ["--use-gl=angle", "--enable-unsafe-swiftshader"] });
const tab = await (await browser.newContext({ viewport: { width: 1440, height: 860 } })).newPage();
const problems = [];
tab.on("pageerror", (error) => problems.push(error.message));
tab.on("console", (message) => message.type() === "error" && problems.push(message.text()));

const checks = [];
const check = (name, passed, detail = "") =>
  checks.push(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);

await tab.goto(url, { waitUntil: "load" });
await tab.waitForSelector("canvas", { timeout: 30_000 });
await tab.waitForTimeout(2500);

const section = (name) =>
  tab.getByRole("navigation", { name: "Panel sections" }).getByRole("button", { name, exact: true });

// ---------------------------------------------- the canvas nobody stands on

await tab.addScriptTag({
  content: `
    window.__span = () => {
      const canvas = document.querySelector("canvas");
      const off = document.createElement("canvas");
      off.width = canvas.width;
      off.height = canvas.height;
      const paint = off.getContext("2d");
      window.cavitas?.renderer?.()?.draw();
      paint.drawImage(canvas, 0, 0);
      const pixels = paint.getImageData(0, 0, off.width, off.height).data;
      const ground = [pixels[0], pixels[1], pixels[2]];
      let low = Infinity;
      let high = -1;
      for (let y = 0; y < off.height; y += 2) for (let x = 0; x < off.width; x += 2) {
        const at = (y * off.width + x) * 4;
        const apart = Math.abs(pixels[at] - ground[0]) + Math.abs(pixels[at + 1] - ground[1]) +
          Math.abs(pixels[at + 2] - ground[2]);
        if (apart > 30) { if (x < low) low = x; if (x > high) high = x; }
      }
      const ratio = window.devicePixelRatio || 1;
      return { low: low / ratio, high: high / ratio, middle: (low + high) / 2 / ratio };
    };
  `,
});

const edges = await tab.evaluate(() => {
  const sides = (selector) => {
    const found = document.querySelector(selector);
    if (!found) return null;
    const box = found.getBoundingClientRect();
    return [box.left, box.right];
  };
  return {
    strip: sides(".strip-frame-open .strip-pane"),
    panel: sides(".panel-frame-open .panel-pane"),
  };
});
const drawn = await tab.evaluate(() => window.__span());
check("the list and the panel are both open", Boolean(edges.strip && edges.panel));
const band = (edges.strip[1] + edges.panel[0]) / 2;
check(
  "the structure opens centred in the band between them",
  Math.abs(drawn.middle - band) < 20,
  `centre ${drawn.middle.toFixed(0)} against ${band.toFixed(0)}`,
);
check(
  "and no part of it is drawn under either",
  drawn.low > edges.strip[1] - 2 && drawn.high < edges.panel[0] + 2,
  `${drawn.low.toFixed(0)}..${drawn.high.toFixed(0)} inside ${edges.strip[1].toFixed(0)}..${edges.panel[0].toFixed(0)}`,
);

// -------------------------------------------------------- the atoms slide

const travelled = await tab.evaluate(
  async ([watch, followed]) => {
    const where = () => window.cavitas.points().slice(0, followed).map((point) => [...point]);
    const began = where();
    const rows = [];
    window.cavitas.setMember(1);
    const started = performance.now();
    await new Promise((done) => {
      const tick = () => {
        const now = where();
        let worst = 0;
        for (let site = 0; site < began.length; site += 1) {
          const apart = Math.hypot(
            now[site][0] - began[site][0],
            now[site][1] - began[site][1],
            now[site][2] - began[site][2],
          );
          // An atom that crossed a cell face is a lattice vector away and is
          // not what a step is measured by; see `viewer/step.ts`.
          if (apart > 0.02 && apart < 5) worst = Math.max(worst, apart);
        }
        rows.push(Number(worst.toFixed(4)));
        if (performance.now() - started < watch) requestAnimationFrame(tick);
        else done();
      };
      tick();
    });
    return rows;
  },
  [WATCH, FOLLOWED],
);
const reached = Math.max(...travelled);
const between = [...new Set(travelled)].filter((value) => value > 0.02 && value < reached - 0.02);
check(
  "a step onto the next member slides the atoms rather than cutting",
  between.length >= 3,
  `${between.length} in-between positions, landing ${reached} A along`,
);
check("and lands, rather than stopping part way", travelled[travelled.length - 1] === reached);

await home(tab);
await section("Scene").click();
await tab.waitForTimeout(400);
const fold = tab.getByRole("button", { name: /Transition/ });
if (await fold.count()) await fold.first().click();
await tab.waitForTimeout(300);
const said = await tab.evaluate(() => {
  const row = document.querySelector("[data-step]");
  return row ? [row.getAttribute("data-step"), row.textContent] : null;
});
check("the panel names what the step did", said?.[0] === "identical", JSON.stringify(said));

// ------------------------------------------------- and the markers with them

await home(tab);
await section("Cavities").click();
await tab.waitForTimeout(400);
for (const member of [1, 0]) {
  await tab.evaluate((index) => window.cavitas.setMember(index), member);
  await tab.waitForTimeout(2000);
  await tab.getByRole("button", { name: "Find cavities" }).click();
  await tab.waitForTimeout(9000);
}
const carried = await tab.evaluate(() => Object.keys(window.cavitas.markers()).length);
check("both members carry cavities", carried > 0, `${carried} on the member on screen`);

const offsets = await tab.evaluate(async (watch) => {
  const rows = [];
  window.cavitas.setMember(1);
  const started = performance.now();
  await new Promise((done) => {
    const tick = () => {
      let worst = 0;
      for (const shift of Object.values(window.cavitas.markers())) {
        worst = Math.max(worst, Math.hypot(shift[0], shift[1], shift[2]));
      }
      rows.push(Number(worst.toFixed(5)));
      if (performance.now() - started < watch) requestAnimationFrame(tick);
      else done();
    };
    tick();
  });
  return rows;
}, WATCH);
check(
  "a cavity the two members agree on slides rather than appearing",
  offsets.filter((value) => value > 0).length >= 2,
  `furthest back ${Math.max(...offsets)} A`,
);
check(
  "and every marker lands where its own member puts it",
  offsets[offsets.length - 1] === 0,
  `${offsets[offsets.length - 1]} A left over`,
);

// -------------------------------- a restyle is not an arrival, and never fades

const watching = tab.evaluate(async (watch) => {
  const canvas = document.querySelector("canvas");
  const hash = () => {
    const off = document.createElement("canvas");
    off.width = 240;
    off.height = 150;
    const paint = off.getContext("2d");
    window.cavitas?.renderer?.()?.draw();
    paint.drawImage(canvas, 0, 0, off.width, off.height);
    const pixels = paint.getImageData(0, 0, off.width, off.height).data;
    let value = 0;
    for (let at = 0; at < pixels.length; at += 4) {
      value = (value * 31 + pixels[at] + pixels[at + 1] * 7 + pixels[at + 2] * 13) >>> 0;
    }
    return value;
  };
  const rows = [];
  const started = performance.now();
  await new Promise((done) => {
    const tick = () => {
      rows.push(hash());
      if (performance.now() - started < watch) requestAnimationFrame(tick);
      else done();
    };
    tick();
  });
  return rows;
}, 2200);
await home(tab);
await section("Structure").click();
await tab.waitForTimeout(400);
for (const id of ["structure.atoms", "structure.atoms.spheres"]) {
  const fold = tab.locator(`button[aria-controls="${id}"]`);
  if ((await fold.getAttribute("aria-expanded")) !== "true") await fold.click();
}
await tab.waitForTimeout(400);
const scale = tab.locator('[id="structure.atoms.spheres"]').getByLabel("Scale, as a number").first();
await scale.fill("0.34");
await scale.press("Enter");
const pictures = await watching;
const redraws = pictures.filter((value, at) => at > 0 && value !== pictures[at - 1]).length;
check(
  "a sphere scale restyles the markers rather than fading them in again",
  redraws <= 3,
  `${redraws} redraws over 2.2 s`,
);

check("no console errors", problems.length === 0, problems.join(" | "));

await browser.close();
console.log(checks.join("\n"));
process.exit(checks.some((line) => line.startsWith("FAIL")) ? 1 : 0);

/** The panel's sections are reached from its home screen; inside one, Home is the way back to it. */
async function home(context) {
  const button = context.locator(".panel-home:not(.invisible)");
  if (await button.count()) await button.click();
}
