/**
 * What the page draws at every frame of a run whose frames are scenes of their own, checked across the whole run at
 * once: every atom copy (site and image) drawn at some frame and not at another is listed, so a copy that comes and
 * goes is found wherever it is, not only where somebody noticed it (user, 2026-11-07: "sovle problems always try to
 * investigate systematically"). The documents are the app session's own, written by
 * `cargo run -p cavitas-desktop --example frame_documents -- RUN DIR`; the check runs only when `RUN_FRAMES=DIR`.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../src/state/defaults";
import { drawnGroups } from "../src/viewer/drawn";
import type { SceneDocument, Settings } from "../src/types";

const folder = process.env.RUN_FRAMES;

/** Each frame's drawn atom copies, as `site@i,j,k`. */
export function drawnCopies(documents: SceneDocument[], settings: Settings, compact = false): Set<string>[] {
  return documents.map((document) => {
    const copies = new Set<string>();
    for (const group of drawnGroups(document, settings, undefined, undefined, compact).groups) {
      for (const entry of group.entries) copies.add(`${entry.site}@${(entry.image ?? [0, 0, 0]).join(",")}`);
    }
    return copies;
  });
}

/** Each copy drawn at some frames and not others, with the frames it is drawn at. */
export function unsteadyCopies(frames: Set<string>[]): Map<string, number[]> {
  const every = new Set(frames.flatMap((copies) => [...copies]));
  const unsteady = new Map<string, number[]>();
  for (const copy of every) {
    const at = frames.flatMap((copies, frame) => (copies.has(copy) ? [frame] : []));
    if (at.length !== frames.length) unsteady.set(copy, at);
  }
  return unsteady;
}

describe.runIf(folder)("a run's frames, each a scene of its own", () => {
  // Read only when a run is named: the suite's body is collected either way.
  const documents = !folder ? [] : readdirSync(folder).filter((name) => name.endsWith(".json")).sort()
    .map((name) => JSON.parse(readFileSync(join(folder, name), "utf8")) as SceneDocument);

  it.each([false, true])("draw the same atom copies at every frame with periodic context on (compact %s)", (compact) => {
    const frames = drawnCopies(documents, { ...DEFAULT_SETTINGS, showPeriodicContext: true }, compact);
    const unsteady = unsteadyCopies(frames);
    const sizes = frames.map((copies) => copies.size);
    console.log(`frames ${frames.length}, copies per frame ${Math.min(...sizes)}..${Math.max(...sizes)}, unsteady ${unsteady.size}`);
    for (const [copy, at] of [...unsteady].slice(0, 40)) console.log(`  ${copy}  drawn at ${at.length} frames: ${at.join(" ")}`);
    expect(unsteady.size).toBe(0);
  });
});

describe("unsteadyCopies", () => {
  it("names each copy missing from some frame, with the frames that draw it", () => {
    const frames = [new Set(["4@0,0,0", "5@0,1,0"]), new Set(["4@0,0,0"]), new Set(["4@0,0,0", "5@0,1,0"])];
    expect([...unsteadyCopies(frames)]).toEqual([["5@0,1,0", [0, 2]]]);
    expect(unsteadyCopies([new Set(["4@0,0,0"]), new Set(["4@0,0,0"])]).size).toBe(0);
  });
});
