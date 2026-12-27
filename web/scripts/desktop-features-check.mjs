/**
 * Installed features in the app's own page, served under the policy text of `tauri.conf.json`, with the actual Rust handler
 * answering its address and its commands: a zip dropped on the window, its card, the script run from the app's address,
 * the switch, a new version that fails and one that starts, and Remove. A script from anywhere else is refused, and so is
 * the app's own address answered with another type. Only a Mac can show that its web view does the same (`spec/desktop/app.md`).
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ID = "org.example.diffusion-paths";
/** Zips of the example `cavitas feature new` writes: one version, one that throws, one that starts again. */
const PACK = `
import json, sys
from pathlib import Path
from cavitas.features import author
work = Path(sys.argv[1])
folder = author.new("Diffusion Paths", work)
manifest, script = folder / "cavitas-feature.json", folder / "web/index.js"
held, text = json.loads(manifest.read_text()), script.read_text()
for version, wrong in (("0.1.0", False), ("0.2.0", True), ("0.3.0", False)):
    manifest.write_text(json.dumps({**held, "version": version}))
    script.write_text(text.replace("await draw(0);", 'throw new Error("no such shape");') if wrong else text.replace('"Path radius"', f'"Path radius {version}"'))
    author.pack(folder, work)
`;

export async function featureChecks({ context, origin, call, temp, root }) {
  execFileSync("python", ["-c", PACK, temp], { cwd: root, stdio: "inherit" });
  const { csp } = JSON.parse(readFileSync(join(root, "rust/cavitas-desktop/tauri.conf.json"), "utf8")).app.security;
  const page = await context.newPage();
  await page.setViewportSize({ width: 1100, height: 760 });
  // The page itself comes with the app's policy.
  await page.route(`${origin}/app/index.html`, async (route) => {
    const answer = await route.fetch();
    await route.fulfill({ response: answer, headers: { ...answer.headers(), "Content-Security-Policy": csp } });
  });
  await page.exposeFunction("nativeCommand", async (command, args = {}) => {
    if (command === "open_file") return call({ command: "open", ...args, cache: join(temp, "feature-cache") });
    if (command === "warm_file") throw new Error("nothing to warm up with");
    if (command === "seek_file") return call({ command: "seek", ...args });
    if (command === "close_file") return call({ command: "close", id: args.id });
    if (command === "file_identity") return { run: null, pending: false, cacheRefused: null };
    if (command === "feature_ask") return call({ command: "feature", ask: args.ask });
    if (["take_pending_paths", "take_handed", "recent_files"].includes(command)) return [];
    return null;
  });
  await page.addInitScript(() => {
    window.__events = {};
    window.violations = [];
    // zod asks once whether text may become code, and reads its schemas without when it may not.
    document.addEventListener("securitypolicyviolation", (event) => { if (event.blockedURI !== "eval") window.violations.push(event.blockedURI); });
    window.__TAURI__ = {
      core: {
        invoke: async (command, args) => {
          const answer = await window.nativeCommand(command, args);
          if (command === "feature_ask" && !["list", "look", "start"].includes(args.ask.do)) window.__events["features-changed"]?.({ payload: null });
          return answer;
        },
        convertFileSrc: (path) => `http://cavitas.localhost/${encodeURIComponent(path)}`,
      },
      event: { listen: (type, heard) => { window.__events[type] = heard; return Promise.resolve(() => delete window.__events[type]); } },
      window: { getCurrentWindow: () => ({ label: "main", isFullscreen: async () => false, onResized: async () => () => {} }) },
    };
  });
  await page.goto(`${origin}/app/index.html`);
  const drop = (path) => page.evaluate((path) => window.__events["tauri://drag-drop"]({ payload: { paths: [path], position: { x: 400, y: 300 } } }), path);
  await page.waitForFunction(() => window.__events["tauri://drag-drop"]);

  // The card says what is trusted, and Cancel installs nothing.
  const card = page.locator("#install");
  await drop(join(temp, "diffusion-paths-0.1.0.zip"));
  await card.waitFor();
  const words = (await card.innerText()).split("\n").filter(Boolean);
  assert.deepEqual(words.slice(0, 4), ["Diffusion Paths 0.1.0", "By Your name", "The path of one atom through the run; click another to follow it", "This feature can do anything you can do on this computer."]);
  await page.screenshot({ path: join(temp, "feature-card.png") });
  await card.getByRole("button", { name: "Cancel" }).click();
  assert.deepEqual(await call({ command: "feature", ask: { do: "list" } }), []);

  await drop(join(root, "desktop/fixtures/stream.extxyz"));
  const tile = page.getByRole("button", { name: "Diffusion Paths", exact: true });
  await page.locator(".ws-chrome").waitFor();
  await page.waitForFunction(() => document.querySelector("#workspace").shadowRoot?.querySelector(".shell-pane canvas, canvas"), null, { timeout: 60000 });
  await drop(join(temp, "diffusion-paths-0.1.0.zip"));
  await card.getByRole("button", { name: "Install" }).click();
  const openPanel = page.getByRole("button", { name: "Open the panel (P)" });
  await openPanel.waitFor({ timeout: 60000 }).catch(() => {});
  if (await openPanel.isVisible()) await openPanel.click();
  await tile.waitFor({ timeout: 30000 }).catch(async (error) => { if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, "feature-stopped.png") }); throw new Error(`${error.message}\n${await page.locator("#notice").innerText()} ${JSON.stringify(await page.evaluate(() => window.violations))}`); });
  await tile.click();
  await page.getByText("Path radius 0.1.0").first().waitFor();
  assert.deepEqual(await page.evaluate(() => window.violations), [], "the policy lets the app's own address through");

  // Nothing from elsewhere: another host, the page's data, or the app's address with another type.
  const imported = (address) => page.evaluate((address) => import(address).then(() => "ran", (error) => error.name), address);
  for (const address of ["https://example.org/feature.js", "http://127.0.0.1:9/feature.js", "data:text/javascript,export default 1", "blob:null/feature"]) assert.equal(await imported(address), "TypeError", address);
  assert.ok((await page.evaluate(() => window.violations)).length >= 3, "the policy itself refused them");
  assert.equal(await imported(`http://cavitas.localhost/features/${ID}/0.1.0/cavitas-feature.json`), "TypeError");

  const until = async (held, said) => {
    const by = Date.now() + 10_000;
    while (!await held()) {
      assert.ok(Date.now() < by, said);
      await page.waitForTimeout(50);
    }
  };
  const listed = async () => (await call({ command: "feature", ask: { do: "list" } }))[0];
  await drop(join(temp, "diffusion-paths-0.2.0.zip"));
  await card.getByRole("button", { name: "Install" }).click();
  await page.locator("#problem").filter({ hasText: "Diffusion Paths 0.2.0 did not start, so 0.1.0 is kept: no such shape" }).waitFor({ timeout: 30000 });
  await page.getByText("Path radius 0.1.0").first().waitFor();
  assert.deepEqual([(await listed()).version, (await listed()).next], ["0.1.0", null]);
  const features = process.env.CAVITAS_FEATURES;
  assert.ok(!existsSync(join(features, ID, "0.2.0")), "the version that did not start left its folder");

  await drop(join(temp, "diffusion-paths-0.3.0.zip"));
  await card.getByRole("button", { name: "Install" }).click();
  await page.getByText("Path radius 0.3.0").first().waitFor({ timeout: 30000 });
  await until(async () => (await listed()).version === "0.3.0", "the version that started did not replace the old one");
  await until(() => !existsSync(join(features, ID, "0.1.0")), "the old version left its folder");

  await page.getByRole("button", { name: "Home", exact: true }).click();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: /^Features/ }).click();
  const row = page.locator(`[data-installed="${ID}"]`);
  await row.getByRole("switch").click();
  await page.waitForFunction((id) => document.querySelector("#workspace").shadowRoot.querySelector(`[data-installed="${id}"] [role="switch"]`).ariaChecked === "false", ID);
  await until(async () => (await listed()).on === false, "the record does not say the feature is off");
  await row.getByRole("switch").click();
  await page.waitForFunction((id) => document.querySelector("#workspace").shadowRoot.querySelector(`[data-installed="${id}"] [role="switch"]`).ariaChecked === "true", ID);
  await page.screenshot({ path: join(temp, "feature-settings.png") });
  await row.getByRole("button", { name: "Diffusion Paths" }).click();
  await row.getByRole("button", { name: "Remove", exact: true }).click();
  await row.getByRole("button", { name: "Remove Diffusion Paths" }).click();
  await page.getByText("No feature is installed.").waitFor();
  assert.ok(!existsSync(join(features, ID)), "removing it left its folder");
  assert.equal((await call({ command: "read", uri: `cavitas://localhost/features/${ID}/0.3.0/web/index.js` })).status, 404);

  // What cannot be installed is said by name and shows no card.
  await drop(join(root, "package.zip"));
  await page.locator("#problem").filter({ hasText: "package.zip" }).waitFor();
  assert.ok(!await card.isVisible());
  // The same version again is a script the window has run before: it is run anew.
  await drop(join(temp, "diffusion-paths-0.3.0.zip"));
  await card.getByRole("button", { name: "Install" }).click();
  await row.waitFor();
  if (process.env.SHOTS) for (const name of ["feature-card.png", "feature-settings.png"]) execFileSync("cp", [join(temp, name), process.env.SHOTS]);
  await page.close();

  const touch = await context.browser().newContext({ viewport: { width: 744, height: 1133 }, isMobile: true, hasTouch: true });
  const finger = await touch.newPage();
  await finger.goto(`${origin}/app/index.html`).catch(() => {});
  await finger.evaluate(() => document.querySelector("#install").showModal());
  for (const name of ["Cancel", "Install"]) {
    const box = await finger.locator("#install").getByRole("button", { name }).boundingBox();
    assert.ok(box.width >= 44 && box.height >= 44, `${name} is ${box.width} x ${box.height} under a finger`);
  }
  await touch.close();
  console.log("Features: card, policy, content type, update, switch and removal through the app's address passed");
}
