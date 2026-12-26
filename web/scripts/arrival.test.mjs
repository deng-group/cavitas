/**
 * That a cavity marker arrives rather than appears.
 *
 * A cavity search takes about half a second and is normally asked for long
 * after the frames are on screen, so markers are a layer that lands late. This
 * checks the landing is drawn: that the picture is still changing while a
 * marker is coming up, and has stopped once it is here.
 *
 * The page must be built with `transition="morph"` and a long
 * `transition_duration`. A marker arrives on the step duration, and a scene
 * that cuts -- which is what one opens on unless it is asked otherwise -- has
 * nothing anywhere fading in, so there would be no landing to catch.
 *
 * Usage: node scripts/arrival.test.mjs [page.html]
 */
import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { pythonPage } from "./python-pages.mjs";

const page = process.argv[2] ?? pythonPage("arrival", `
base = Structure.from_file("tests/data/Al_0co2_empty.cif")
view = cavitas.View(base, show_cavities=True, transition="morph", transition_duration=2000)
(out / "page.html").write_text(view.page_html())
`);

const checks = [];
const check = (name, passed, detail = "") =>
  checks.push(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);

const browser = await chromium.launch({ args: ["--use-gl=angle", "--enable-unsafe-swiftshader"] });
const tab = await (await browser.newContext({ viewport: { width: 800, height: 560 } })).newPage();
const problems = [];
tab.on("pageerror", (error) => problems.push(error.message));
tab.on("console", (message) => message.type() === "error" && problems.push(message.text()));

await tab.goto(pathToFileURL(resolve(page)).href, { waitUntil: "networkidle" });
await tab.waitForSelector("canvas", { timeout: 20_000 });
await tab.evaluate(() => window.cavitas.setChrome(false));

const shot = async () => (await tab.locator("canvas").screenshot()).toString("base64");

const early = await shot();
await tab.waitForTimeout(9000);
const arrived = await shot();
await tab.waitForTimeout(900);
const settled = await shot();

check("a marker is still arriving shortly after it is drawn", early !== arrived);
check("and has stopped once it is here", arrived === settled);
check("no console errors", problems.length === 0, problems.join(" | "));

await browser.close();
console.log(checks.join("\n"));
process.exit(checks.some((line) => line.startsWith("FAIL")) ? 1 : 0);
