/**
 * Drive the built viewer through the interactions it exists for.
 *
 * A screenshot proves the page draws. This proves the page works: it opens a
 * cavity, types into a pose field, steps one with the keyboard, scrolls with
 * alt held, resizes and collapses the panel, and saves a CIF, checking after
 * each that the scene and the downloaded file actually changed.
 *
 * Usage: node scripts/drive.mjs <page.html> <out-directory>
 */
import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";

const [page, outDir] = process.argv.slice(2);
if (!page || !outDir) {
  console.error("usage: node scripts/drive.mjs <page.html> <out-directory>");
  process.exit(2);
}
mkdirSync(resolve(outDir), { recursive: true });

const browser = await chromium.launch({ args: ["--use-gl=angle", "--enable-unsafe-swiftshader"] });
const context = await browser.newContext({
  viewport: { width: 1360, height: 800 },
  deviceScaleFactor: 2,
  acceptDownloads: true,
});
const tab = await context.newPage();
const problems = [];
tab.on("console", (message) => {
  if (message.type() === "error") problems.push(`console: ${message.text()}`);
});
tab.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));

const checks = [];
const check = (name, passed, detail = "") =>
  checks.push(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);

const shoot = (name) => tab.screenshot({ path: join(resolve(outDir), `${name}.png`) });

await tab.goto(pathToFileURL(resolve(page)).href, { waitUntil: "networkidle" });
await tab.waitForSelector("canvas", { timeout: 20_000 });
await tab.waitForTimeout(2000);
await shoot("01-initial");

// A guest repeated into a neighbouring cell is drawn at 0.2 by default, which
// over a white canvas is too pale for a pixel comparison to see move at all.
// The copies are brought up to full strength first, so the check below measures
// whether they follow the pose rather than whether they are dark enough to
// register. It is a viewer setting like any other, and it is put back after.
const pane = tab.locator(".panel-pane");
await openTab("Structure");
await openFold("structure.neighbours");
const neighbourGuest = tab.locator('input[aria-label="Guest"]').first();
await neighbourGuest.fill("1");
await tab.waitForTimeout(700);

// The scene opens on the one cell that was asked about. The copies in the
// neighbouring cells are what the check below is about, so they are turned on
// here rather than assumed, and put back with the guest opacity afterwards.
const cellsAlongA = tab.locator('input[aria-label="Cells along a"]');
const cellsAlongB = tab.locator('input[aria-label="Cells along b"]');
await cellsAlongA.fill("3");
await cellsAlongB.fill("3");
await tab.waitForTimeout(1200);

// --- the cavity list -------------------------------------------------------
await openTab("Cavities");
const rows = pane.locator("[data-cavity-list] [data-page-row] button[aria-label^='Open']");
check("cavity rows render", (await rows.count()) > 0, `${await rows.count()} rows`);

await rows.first().click();
await tab.waitForTimeout(300);
const angleX = tab.locator('input[aria-label$="angle x"]').first();
check("pose editor opens for a filled cavity", await angleX.isVisible().catch(() => false));

// --- typing a pose ---------------------------------------------------------
if (await angleX.isVisible().catch(() => false)) {
  const before = await canvasHash(tab);
  const beforeThirds = await columnHashes(tab);
  await angleX.fill("45");
  await tab.waitForTimeout(400);
  check("typing an angle moves the guest", (await canvasHash(tab)) !== before);

  // The repeats draw the same guest again in the cells around the one being
  // edited. Every copy has to follow it, so the left and right thirds of the
  // canvas must both change, not just the middle where the panel is pointing.
  const afterThirds = await columnHashes(tab);
  const moved = beforeThirds.map((value, index) => value !== afterThirds[index]);
  check("every repeated copy of the guest moves with it", moved.every(Boolean),
    `left=${moved[0]} middle=${moved[1]} right=${moved[2]}`);

  // No arrow key changes a value (`ui/NumberField.tsx`, since e4baaa1): a field
  // is clicked in to read it as often as to set it, and the arrow pressed there
  // must not redraw the scene.
  const value = await angleX.inputValue();
  await angleX.focus();
  for (const key of ["ArrowUp", "Shift+ArrowUp", "ArrowRight", "ArrowLeft", "ArrowDown"]) {
    await tab.keyboard.press(key);
  }
  await tab.waitForTimeout(150);
  check("an arrow key leaves a focused field's value alone", (await angleX.inputValue()) === value,
    `${value} -> ${await angleX.inputValue()}`);

  // --- the clearance -------------------------------------------------------
  //
  // The page no longer prints the margin, so it is read from the automation
  // hook, which computes it exactly as the page used to. It has to answer the
  // keystroke, and it has to turn negative when the pose actually clashes.
  const pageLabel = await tab.locator("[data-cavity-page]").first().getAttribute("data-cavity-page");
  const clearanceOf = () => tab.evaluate((label) => window.cavitas.clearance(label), pageLabel);
  const shown = await clearanceOf();
  check("the pose has a clearance", shown !== null, String(shown));

  if (shown !== null) {
    await angleX.fill("30");
    await tab.waitForTimeout(250);
    const turned = await clearanceOf();
    check("changing an angle changes the clearance", turned !== shown, `${shown} -> ${turned}`);

    // Turning a small guest inside a roomy cavity need never clash, so the
    // clash is found by walking it into a wall instead.
    const offsetX = tab.locator('input[aria-label$="offset x"]').first();
    let clashed = false;
    for (const offset of [1, 2, 3, 4, 5]) {
      await offsetX.fill(String(offset));
      await tab.waitForTimeout(150);
      if ((await clearanceOf()) < 0) {
        clashed = true;
        break;
      }
    }
    check("walking a guest into a wall turns the clearance negative", clashed, String(await clearanceOf()));
  }

  await tab.locator('button:has-text("Reset")').first().click();
  await tab.waitForTimeout(300);
  check("reset restores the searched pose", Number(await angleX.inputValue()) < 90.1);
  check("the restored pose is clear again", (await clearanceOf()) >= 0);
}
await shoot("02-pose-open");

await openTab("Structure");
await neighbourGuest.fill("0.2");
await cellsAlongA.fill("1");
await cellsAlongB.fill("1");
await tab.waitForTimeout(800);
await openTab("Cavities");

// --- alt + scroll fog ------------------------------------------------------
const canvas = tab.locator("canvas").first();
const box = await canvas.boundingBox();
await tab.keyboard.down("Alt");
await tab.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
for (let step = 0; step < 4; step += 1) await tab.mouse.wheel(0, -120);
await tab.keyboard.up("Alt");
await tab.waitForTimeout(600);
// Read off the control the fog belongs to rather than off the scene: the haze
// over a pale structure is a few levels of grey, and the panel is where the
// setting is said out loud.
await openTab("Scene");
const fogField = tab.locator('input[aria-label="Depth fog, as a number"]');
const fogLevel = Number(await fogField.inputValue());
check("alt+scroll raises the depth fog", fogLevel > 0, `fog at ${fogLevel}`);
await shoot("03-fog");

// --- the lattice repeat ----------------------------------------------------
await openTab("Structure");
const cellsAlongC = tab.locator('input[aria-label="Cells along c"]');
const beforeRepeat = await canvasHash(tab);
await cellsAlongC.fill("3");
await tab.waitForTimeout(1200);
check("changing the repeat rebuilds the scene", (await canvasHash(tab)) !== beforeRepeat);
await shoot("04-repeat");
await cellsAlongC.fill("1");
await tab.waitForTimeout(800);

// --- panel resize and collapse --------------------------------------------
const startWidth = (await pane.boundingBox()).width;
const grip = tab.locator('[role="separator"][aria-label="Resize the panel"]');
const gripBox = await grip.boundingBox();
await tab.mouse.move(gripBox.x + gripBox.width / 2, gripBox.y + gripBox.height / 2);
await tab.mouse.down();
await tab.mouse.move(gripBox.x - 90, gripBox.y + gripBox.height / 2, { steps: 8 });
await tab.mouse.up();
await tab.waitForTimeout(400);
const endWidth = (await pane.boundingBox()).width;
check("dragging the grip widens the panel", endWidth > startWidth + 40, `${startWidth} -> ${endWidth}`);
await shoot("05-resized");

// The pane stays mounted and slides out, so what proves it closed is that it is
// off the right edge and no longer reachable, not that it left the document.
await tab.locator('button[aria-label="Close the panel (P)"]').click();
await tab.waitForTimeout(600);
const closedBox = await pane.boundingBox();
check("the panel slides out of the way", closedBox.x >= 1360 - 4, `left edge at ${Math.round(closedBox.x)}`);
check("a closed panel is out of reach", await pane.isHidden());
await shoot("06-collapsed");
await tab.locator('button[aria-label="Open the panel (P)"]').click();
await tab.waitForTimeout(600);

// --- keyboard shortcuts ----------------------------------------------------
const beforeView = await canvasHash(tab);
await tab.locator("canvas").first().click({ position: { x: 5, y: 5 } });
await tab.keyboard.press("x");
await tab.waitForTimeout(600);
check("a camera shortcut turns the scene", (await canvasHash(tab)) !== beforeView);

// --- the camera as numbers -------------------------------------------------
//
// The claim is that the fields and the mouse are two ways at one camera, so
// both directions are driven: typed values have to move the scene, and a drag
// has to come back out in the boxes. A readout that only followed the mouse
// would look right in a screenshot and be useless in a script.
await openTab("Scene");
const cameraY = tab.locator('input[aria-label="Camera angle y"]');
const cameraZoom = tab.locator('input[aria-label="Camera zoom"]');
check("the scene panel reads the camera out as numbers", await cameraY.isVisible().catch(() => false));
if (await cameraY.isVisible().catch(() => false)) {
  const squareOn = await canvasHash(tab);
  await cameraY.fill("35");
  await tab.waitForTimeout(400);
  check("typing a camera angle turns the scene", (await canvasHash(tab)) !== squareOn);
  check(
    "the angle field keeps what it was given",
    Math.abs(Number(await cameraY.inputValue()) - 35) < 0.01,
    `reads ${await cameraY.inputValue()}`,
  );

  const beforeZoom = await canvasHash(tab);
  await cameraZoom.fill("2");
  await tab.waitForTimeout(400);
  check("typing a zoom moves the camera in", (await canvasHash(tab)) !== beforeZoom);

  const scene = await tab.locator("canvas").first().boundingBox();
  const midX = scene.x + scene.width / 2;
  const midY = scene.y + scene.height / 2;
  await tab.mouse.move(midX, midY);
  await tab.mouse.down();
  await tab.mouse.move(midX + 140, midY, { steps: 12 });
  await tab.mouse.up();
  await tab.waitForTimeout(400);
  check(
    "dragging the scene writes back into the fields",
    Math.abs(Number(await cameraY.inputValue()) - 35) > 1,
    `reads ${await cameraY.inputValue()}`,
  );

  await tab.locator('button:has-text("Reset camera")').click();
  await tab.waitForTimeout(400);
  check(
    "reset puts the camera back where the scene opened",
    Math.abs(Number(await cameraY.inputValue())) < 0.01 &&
      Math.abs(Number(await cameraZoom.inputValue()) - 1) < 0.01,
    `angle ${await cameraY.inputValue()}, zoom ${await cameraZoom.inputValue()}`,
  );
}

// --- saving ----------------------------------------------------------------
//
// Where the browser offers one, saving opens the operating system's own dialog,
// which no automation can drive and which never produces a download event. The
// picker is taken away here so the fallback path runs — that is the path a
// notebook iframe and every non-Chromium browser take anyway, so it is the one
// worth checking, and it is the only one that can be checked at all.
await tab.evaluate(() => {
  delete window.showSaveFilePicker;
});
await openTab("Export");
await openFold("export.structure");
// Without a kernel to write through, the button downloads, and says so.
const download = tab.waitForEvent("download", { timeout: 15_000 }).catch(() => null);
await tab.locator('button:has-text("Download CIF")').click();
const file = await download;
if (file) {
  const path = join(resolve(outDir), file.suggestedFilename());
  await file.saveAs(path);
  const { readFileSync } = await import("node:fs");
  const text = readFileSync(path, "utf-8");
  check("Save CIF downloads a P1 cell", text.includes("_symmetry_space_group_name_H-M") && text.includes("_atom_site_fract_x"));
  check("the CIF carries every site", text.trim().split("\n").length > 100, `${text.trim().split("\n").length} lines`);
} else {
  check("Save CIF downloads a P1 cell", false, "no download event");
}

// --- the export tab --------------------------------------------------------
const whole = await savePng("whole");
if (whole) {
  const { statSync } = await import("node:fs");
  check("Save PNG downloads an image", statSync(whole).size > 5000, `${statSync(whole).size} bytes`);
} else {
  check("Save PNG downloads an image", false, "no download event");
}

// A canvas is the shape of the window and a structure is not, so cropping has
// to come back with a smaller image — and one that is still an image.
await tab.locator('button[aria-label="Trim the empty background from the capture"]').click();
await tab.waitForTimeout(200);
const trimmed = await savePng("cropped");
if (whole && trimmed) {
  const full = pngSize(whole);
  const cut = pngSize(trimmed);
  check(
    "cropping trims the empty margin off the capture",
    cut.width > 0 && (cut.width < full.width || cut.height < full.height),
    `${full.width}x${full.height} -> ${cut.width}x${cut.height}`,
  );
  check(
    "a cropped capture still holds the scene",
    cut.width > full.width / 8 && cut.height > full.height / 8,
    `${cut.width}x${cut.height}`,
  );
} else {
  check("cropping trims the empty margin off the capture", false, "no download event");
}
await shoot("07-export");

await browser.close();
writeFileSync(join(resolve(outDir), "report.txt"), checks.join("\n"));
console.log(checks.join("\n"));
console.log(problems.length ? `\nproblems:\n  ${problems.join("\n  ")}` : "\nproblems: none");
process.exit(checks.some((line) => line.startsWith("FAIL")) || problems.length ? 1 : 0);

/** Press Save PNG and keep the file, under a name of this run's choosing. */
async function savePng(stem) {
  const png = tab.waitForEvent("download", { timeout: 30_000 });
  await tab.locator('button:has-text("Save PNG")').click();
  const image = await png.catch(() => null);
  if (!image) return null;
  const path = join(resolve(outDir), `${stem}.png`);
  await image.saveAs(path);
  return path;
}

/**
 * A PNG's pixel dimensions, read from its header.
 *
 * IHDR is always the first chunk and always at the same offset, so the width
 * and height are two big-endian words sixteen bytes in. That is the whole of
 * what a crop has to be checked against, and it needs no decoder to read.
 */
function pngSize(path) {
  const bytes = readFileSync(path);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/** Open one of the panel's sections by the name under its icon. */
async function openTab(title) {
  await home(tab);
  await tab.locator(`nav[aria-label="Panel sections"] button:has-text("${title}")`).click();
  await tab.waitForTimeout(300);
}

/**
 * Unfold one named group, if it is not already open.
 *
 * Most groups start closed — a tab is a short list of subjects rather than a
 * column of every control it owns — so anything below one has to be asked for
 * first. Idempotent, so a group that is already open is left alone rather than
 * shut.
 */
async function openFold(id) {
  const header = tab.locator(`button[aria-controls="${id}"]`);
  if ((await header.getAttribute("aria-expanded")) === "false") await header.click();
  await tab.waitForTimeout(300);
}

/**
 * A checksum of each vertical third of the drawn structure, not of the window.
 *
 * The scene is full-bleed and the structure is framed inside it, so thirds of
 * the canvas would put most of a wide window's blank margin in the outer two and
 * every guest in the middle one. The columns that carry ink are found first and
 * split three ways, which is what the check is actually asking about: whether
 * the copies at the edges of the structure moved with the one in the centre.
 */
async function columnHashes(tab) {
  return tab.evaluate(() => {
    const node = document.querySelector("canvas");
    const copy = document.createElement("canvas");
    copy.width = node.width;
    copy.height = node.height;
    const context = copy.getContext("2d");
    window.cavitas?.renderer?.()?.draw();
    context.drawImage(node, 0, 0);
    const { data } = context.getImageData(0, 0, node.width, node.height);

    const inked = (column) => {
      for (let row = 0; row < node.height; row += 4) {
        const index = (row * node.width + column) * 4;
        if (data[index] < 245 || data[index + 1] < 245 || data[index + 2] < 245) return true;
      }
      return false;
    };
    let first = 0;
    let last = node.width - 1;
    while (first < last && !inked(first)) first += 1;
    while (last > first && !inked(last)) last -= 1;

    // All three channels, not just red: a periodic guest is drawn at 0.2 over
    // white, and pale pink has exactly white's red channel. Sampling red alone
    // reported the faded copies as motionless whatever they did.
    const width = Math.max(1, Math.floor((last - first + 1) / 3));
    return [0, 1, 2].map((third) => {
      const band = context.getImageData(first + third * width, 0, width, node.height).data;
      let hash = 0;
      for (let index = 0; index < band.length; index += 4) {
        hash = (hash * 31 + band[index] + 7 * band[index + 1] + 13 * band[index + 2]) | 0;
      }
      return hash;
    });
  });
}

/** A cheap checksum of the whole frame; sampling one edge misses local motion. */
async function canvasHash(tab) {
  return tab.evaluate(() => {
    const node = document.querySelector("canvas");
    if (!node) return "";
    window.cavitas?.renderer?.()?.draw();
    const text = node.toDataURL();
    let hash = 0;
    for (let index = 0; index < text.length; index += 1) {
      hash = (hash * 31 + text.charCodeAt(index)) | 0;
    }
    return `${text.length}:${hash}`;
  });
}

/**
 * The panel's sections are reached from its home screen; inside one, Home is
 * the way back to it. A page (a cavity, the lattice box, the cut plane) has no
 * Home: its back arrow stands in that slot, so the page is left first.
 */
async function home(context) {
  const back = context.locator('.panel-header button[aria-label^="Back to"]');
  if (await back.count()) {
    await back.first().click();
    await tab.waitForTimeout(200);
  }
  const button = context.locator(".panel-home:not(.invisible)");
  if (await button.count()) await button.click();
}
