import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/**
 * The pages a browser suite opens when it is given none: a Python script of the suite's own writes or serves them with
 * this checkout's package, so one command runs the suite.
 *
 * Every script starts with `np`, `Lattice`, `Structure`, `Path` and `cavitas` imported, and `out`, a folder of its own
 * that goes when the suite ends.
 */
const REPO = resolve(import.meta.dirname, "../..");
const PYTHON = process.env.PYTHON ?? "python";
const PRELUDE = `
import json, sys, threading, warnings
from pathlib import Path
import numpy as np
from pymatgen.core import Lattice, Structure
import cavitas
warnings.simplefilter("ignore")
out = Path(sys.argv[1])
def serving(**addresses):
    print("SERVING " + json.dumps(addresses), flush=True)
    threading.Event().wait()
`;
const environment = () => ({ ...process.env, PYTHONPATH: REPO });

/** A folder that goes when the suite ends. */
export function ownFolder(name) {
  const folder = mkdtempSync(join(tmpdir(), `cavitas-${name}-`));
  process.on("exit", () => rmSync(folder, { recursive: true, force: true }));
  return folder;
}

/** Run `script`, which writes `file` in `out`, and return that file's path. */
export function pythonPage(name, script, file = "page.html") {
  const out = ownFolder(name);
  execFileSync(PYTHON, ["-c", PRELUDE + script, out], { cwd: REPO, env: environment(), stdio: ["ignore", "ignore", "inherit"], maxBuffer: 256 * 1024 * 1024 });
  return join(out, file);
}

/** Run `script`, which ends with `serving(name=address, ...)`, until the suite ends, and return those addresses. */
export async function pythonServed(name, script) {
  const server = spawn(PYTHON, ["-u", "-c", PRELUDE + script, ownFolder(name)], { cwd: REPO, env: environment(), stdio: ["ignore", "pipe", "inherit"] });
  process.on("exit", () => server.kill());
  return new Promise((done, fail) => {
    let said = "";
    server.stdout.on("data", (chunk) => {
      said += chunk;
      const line = said.split("\n").slice(0, -1).find((one) => one.startsWith("SERVING "));
      if (!line) return;
      // The suite ends when its own work does, not when the pages' server would.
      server.unref();
      server.stdout.unref();
      done(JSON.parse(line.slice("SERVING ".length)));
    });
    server.on("exit", (code) => fail(new Error(`the pages' script ended with ${code} before it served them`)));
  });
}

/**
 * `band()`: seven frames of acetylene in ALF's largest cavity, which turns 30 degrees a frame for three and then moves a
 * quarter of an angstrom a frame. `as_documents(band())` serves it as a set that carries a scene a member, as one whose
 * members do not pack does, for the checks of a member's own search and of the step between two.
 */
export const TURNING_BAND = `
base = Structure.from_file("tests/data/Al_0co2_empty.cif")
centre = np.array(cavitas.View(base).cavities[0]["cartesian"])
def band():
    frames = []
    for degrees, lift in [(0, 0), (30, 0), (60, 0), (90, 0), (90, 0.25), (90, 0.5), (90, 0.75)]:
        along = np.array([np.cos(np.radians(degrees)), np.sin(np.radians(degrees)), 0.0])
        frame = base.copy()
        for symbol, place in [("H", -1.66), ("C", -0.6), ("C", 0.6), ("H", 1.66)]:
            frame.append(symbol, centre + [0, 0, lift] + place * along, coords_are_cartesian=True)
        frames.append(frame)
    return frames
def as_documents(frames, **options):
    from cavitas.studio import selection
    pack, selection.pack_selection = selection.pack_selection, lambda *args, **kept: None
    try:
        return cavitas.View(frames, query="band", cavities=(), transition="morph", chrome_on_hover=False, **options)
    finally:
        selection.pack_selection = pack
`;
