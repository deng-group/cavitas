/**
 * Put the deterministic document used by the browser suite into the ignored
 * root page.
 *
 * The page is deliberately not committed: Vite packages whatever scene was
 * already there, while a clean checkout has no page at all. The browser tests
 * need a scene with cavities and a guest, not whichever page a developer last
 * happened to build, so the suite prepares one from the committed contact
 * fixture before it starts.
 */
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const HERE = import.meta.dirname;
const ROOT = resolve(HERE, "../..");
const BUNDLE = resolve(ROOT, "cavitas/studio/assets/cavitas-ui.html");
const CONTACTS = resolve(HERE, "contacts.fixture.json");
const OUTPUT = resolve(ROOT, "scene.html");

const bundle = readFileSync(BUNDLE, "utf8");
const fixture = JSON.parse(readFileSync(CONTACTS, "utf8"));
const document = { ...fixture.document };

// The contact fixture predates the grouping ladder. Keep the source document
// shared with the cross-language contact check, and add the small extra fact
// the tolerance panel test reads from the page.
const familyByGroup = new Map();
for (const [index, cavity] of document.cavities.entries()) {
  const family = familyByGroup.get(cavity.group) ?? [];
  family.push(index);
  familyByGroup.set(cavity.group, family);
}
const families = [...familyByGroup.values()];
// The suite presses the viewer's buttons without first moving the pointer over the scene, so they stay shown rather than fading until hovered (chrome_on_hover, on by default since 0.3).
document.style = { ...document.style, chromeOnHover: false };
const labels = document.cavities.map((cavity) => cavity.label);
document.grouping = {
  rungs: [0.0001, 0.0003, 0.001, 0.003, 0.01, 0.03, 0.1, 0.3, 1.0].map((symprec) => ({
    symprec,
    families,
    labels,
  })),
  index: 4,
};

/** Put whole in its place, since suites run side by side and each prepares the page it opens. */
const put = (path, text) => {
  writeFileSync(`${path}.${process.pid}`, text, "utf8");
  renameSync(`${path}.${process.pid}`, path);
};

if (!bundle.includes("<head>")) {
  throw new Error(`the committed viewer bundle is not an HTML page: ${BUNDLE}`);
}

const script = `<script>window.__CAVITAS_SCENE__=${JSON.stringify(document)};</script>`;
put(OUTPUT, bundle.replace("<head>", `<head>${script}`));
console.log(`prepared ${OUTPUT}`);
