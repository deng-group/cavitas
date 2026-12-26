/**
 * The save dialog, driven against a session that is only pretending.
 *
 * The dialog's whole job is a conversation: ask what is in a directory, draw
 * it, walk into another, and finally say where the file goes. None of that
 * needs Python to be real — it needs the two routes to answer — so this stands
 * a fake session in front of the built page and presses the buttons a person
 * would. What it is checking is that a folder can be reached and that the save
 * carries the folder that was reached, which is the whole feature.
 *
 * A row is named by what pressing it does (`spec/panel/tooltips.md`): "Open <folder>", "Use the name <file>".
 *
 * Usage: node scripts/savepanel.test.mjs [--shot]
 */
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright";

const here = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(here, "../..");
const BUNDLE = resolve(REPO, "cavitas/studio/assets/cavitas-ui.html");
const SHOT = process.argv.includes("--shot");

if (!existsSync(BUNDLE)) {
  console.error("build the bundle first: npm run build");
  process.exit(1);
}

const checks = [];
const check = (name, passed, detail = "") => {
  checks.push(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
};

/** The scene the built page opens on, taken from the example the build keeps. */
const scene = readFileSync(resolve(REPO, "scene.html"), "utf-8").match(
  /<script>window\.__CAVITAS_SCENE__=.*?;<\/script>/s,
)?.[0];
if (!scene) {
  console.error("scene.html carries no scene to open on");
  process.exit(1);
}

// `__CAVITAS_RETURN__` is what tells the page a session is behind it, and the
// address it answers on. Both routes are served by the route handler below.
const page_html = readFileSync(BUNDLE, "utf-8").replace(
  "<head>",
  `<head>${scene}<script>window.__CAVITAS_RETURN__="https://session.test/";</script>`,
);
const host = resolve(REPO, "savepanel.test.html");
process.on("exit", () => rmSync(host, { force: true }));
writeFileSync(host, page_html, "utf-8");

/** One machine's worth of directories, as the far end would report them. */
const TREE = {
  "/work/run": ["results", "scratch", "notes.txt", "cavitas-structure.cif"],
  "/work/run/results": ["day-one"],
  "/work/run/results/day-one": [],
};

let lastExport = null;

const browser = await chromium.launch({ executablePath: chromeBinary() });
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await context.newPage();

/**
 * The headers a real session sends back.
 *
 * The page is opened from a file:// URL, so its origin is opaque and every one
 * of these posts is cross-origin with a preflight in front of it — exactly the
 * shape a notebook frame produces, and the reason the session server answers
 * with a wildcard. A fulfilled route that left them out would fail here for a
 * reason that has nothing to do with the dialog.
 */
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

async function preflight(route) {
  if (route.request().method() !== "OPTIONS") return false;
  await route.fulfill({ status: 204, headers: CORS });
  return true;
}

await page.route("https://session.test/browse", async (route) => {
  if (await preflight(route)) return;
  const asked = route.request().postDataJSON();
  const path = asked.action === "folder" ? `${asked.path}/${asked.name}` : asked.path || "/work/run";
  const names = TREE[path];
  if (!names) {
    await route.fulfill({ headers: CORS, json: { id: asked.id, ok: false, error: `${path} is not there` } });
    return;
  }
  await route.fulfill({
    headers: CORS,
    json: {
      id: asked.id,
      ok: true,
      path,
      name: path.split("/").pop(),
      parent: path === "/" ? null : path.slice(0, path.lastIndexOf("/")) || "/",
      entries: names.map((name) => ({
        name,
        kind: name.includes(".") ? "file" : "dir",
      })),
      truncated: false,
      writable: true,
      places: [
        { label: "Working directory", path: "/work/run" },
        { label: "Home", path: "/work/run" },
      ],
      separator: "/",
    },
  });
});

await page.route("https://session.test/export", async (route) => {
  if (await preflight(route)) return;
  lastExport = route.request().postDataJSON();
  await route.fulfill({
    headers: CORS,
    json: { id: lastExport.id, ok: true, path: `${lastExport.directory}/${lastExport.name}` },
  });
});

await page.goto(pathToFileURL(host).href, { waitUntil: "domcontentloaded" });

// The CIF rather than the capture: it is written by the page itself, so it is
// the one export that is not a capture of the canvas.
await page.getByRole("button", { name: "Export", exact: true }).click();
// The structure fold, which starts closed: the picture is the one left open.
await page.getByRole("button", { name: /^Structure/ }).first().click();
await page.getByRole("button", { name: "Save CIF…" }).click();

const dialog = page.getByRole("dialog", { name: "Save CIF" });
await dialog.waitFor({ timeout: 10_000 });
check("the dialog opens rather than a silent download", await dialog.isVisible());
// The listing is fetched after the dialog opens, so it is waited for rather
// than read on the frame the dialog appeared: asserting on that frame is a
// race the page wins or loses depending on how long its shaders took.
const listed = dialog.getByRole("button", { name: "Open results", exact: true });
await listed.waitFor({ timeout: 10_000 }).catch(() => {});
check("it lists what the session says is there", await listed.isVisible());
check(
  "files are listed too, so a name about to be written over can be seen",
  await dialog.getByRole("button", { name: "Use the name notes.txt", exact: true }).isVisible(),
);
check(
  "the name is seeded from the panel, with the format's extension",
  (await dialog.getByLabel("File name").inputValue()).endsWith(".cif"),
);

// A name already in the folder is said out loud rather than written over quietly.
await dialog.getByLabel("File name").fill("cavitas-structure.cif");
check(
  "a name already there warns before it is written over",
  await dialog.getByText("will be written over").isVisible(),
);

await dialog.getByRole("button", { name: "Open results", exact: true }).click();
await dialog.getByRole("button", { name: "Open day-one", exact: true }).waitFor({ timeout: 10_000 });
check(
  "walking into a folder follows the path",
  (await dialog.getByLabel("Folder to save in").inputValue()) === "/work/run/results",
);

if (SHOT) await page.screenshot({ path: resolve(REPO, "save-panel.png") });

await dialog.getByLabel("File name").fill("run-one");
await dialog.getByRole("button", { name: "Save", exact: true }).click();
await dialog.waitFor({ state: "detached", timeout: 20_000 });

check("the request carries the folder that was walked to", lastExport?.directory === "/work/run/results");
check("and the name as it was typed, with its extension", lastExport?.name === "run-one.cif");
check("a file this page built travels as bytes rather than as a description", Boolean(lastExport?.data));
check(
  "the panel says where the file actually landed",
  await page.getByText("/work/run/results/run-one.cif").isVisible(),
);

await browser.close();

console.log(checks.join("\n"));
process.exit(checks.some((line) => line.startsWith("FAIL")) ? 1 : 0);

/**
 * The browser to drive, preferring whatever Playwright installed for itself.
 *
 * An environment that ships one chromium and a newer Playwright will not find
 * it by version, and a smoke test that cannot start is worth nothing, so the
 * one on the machine is named directly when the expected one is missing.
 */
function chromeBinary() {
  if (existsSync(chromium.executablePath())) return undefined;
  const root = process.env.PLAYWRIGHT_BROWSERS_PATH;
  if (!root || !existsSync(root)) return undefined;
  return readdirSync(root)
    .filter((name) => name.startsWith("chromium-"))
    .sort()
    .map((name) => join(root, name, "chrome-linux", "chrome"))
    .find((path) => existsSync(path));
}
