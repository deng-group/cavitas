/**
 * A page carrying a sequence, for the browser checks that are about one.
 *
 * `prepare-scene.mjs` builds the still scene from the committed contact
 * fixture. This builds a band out of the same document: the guest walks across
 * its cavity, frame by frame, and everything else stays where it is. Five
 * frames of a hundred and seven sites is a few kilobytes, so it is generated
 * here rather than committed, exactly as the still page is.
 *
 * It exists because a sequence is the case the pose editor was blind in. The
 * fields were drawn, the numbers moved, and the guest on screen did not — first
 * because nothing wrote the pose into the frames, and then, once something did,
 * because the search that names the guest had left the page holding two copies
 * of the band and the pose went into the one that was not drawn.
 */
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const HERE = import.meta.dirname;
const ROOT = resolve(HERE, "../..");
const BUNDLE = resolve(ROOT, "cavitas/studio/assets/cavitas-ui.html");
const CONTACTS = resolve(HERE, "contacts.fixture.json");
const OUTPUT = resolve(ROOT, "band.html");
const ANSWER = resolve(ROOT, "band-search.json");

/** How many frames, and how far the guest travels between two of them. */
const COUNT = 5;
const STEP = 0.3;

const bundle = readFileSync(BUNDLE, "utf8");
const document = { ...JSON.parse(readFileSync(CONTACTS, "utf8")).document };
const sites = document.sites.length;
const guests = new Set(document.guests.flatMap((guest) => guest.sites));

const positions = new Float32Array(COUNT * sites * 3);
for (let frame = 0; frame < COUNT; frame += 1) {
  document.sites.forEach((site, index) => {
    const at = (frame * sites + index) * 3;
    positions[at] = site.cartesian[0] + (guests.has(index) ? frame * STEP : 0);
    positions[at + 1] = site.cartesian[1];
    positions[at + 2] = site.cartesian[2];
  });
}

document.style = { ...document.style, showCavities: true };
document.frames = {
  count: COUNT,
  sites,
  positions: Buffer.from(positions.buffer).toString("base64"),
  labels: Array.from({ length: COUNT }, (_, frame) => `image ${frame}`),
  fps: 12,
  autoplay: false,
  mode: "loop",
  movingFramework: false,
};

/** Put whole in its place, since suites run side by side and each prepares the page it opens. */
const put = (path, text) => {
  writeFileSync(`${path}.${process.pid}`, text, "utf8");
  renameSync(`${path}.${process.pid}`, path);
};

if (!bundle.includes("<head>")) {
  throw new Error(`the committed viewer bundle is not an HTML page: ${BUNDLE}`);
}
// The page opens the way a band from Python does, with no cavities and so no
// guest named, and the search answers with the whole scene: the same frames
// block, now with the cavities and the guest sitting in one of them.
const opening = { ...document, cavities: [], guests: [] };
const script = `<script>window.__CAVITAS_SCENE__=${JSON.stringify(opening)};</script>`;
put(OUTPUT, bundle.replace("<head>", `<head>${script}`));
put(ANSWER, JSON.stringify({ ok: true, document, seconds: 0 }));
console.log(`prepared ${OUTPUT} and ${ANSWER}`);
