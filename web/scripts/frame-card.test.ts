/**
 * The frame card as home's copy writes it (`spec/panel/frame-card.md`): the
 * lines `cavitas.View(card)` reads back, the lines for the reader, and the
 * lines left out.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { frameCard } from "../src/lib/frame-card";
import { DEFAULT_SETTINGS } from "../src/state/defaults";
import type { SceneDocument, Vec3 } from "../src/types";

const positions: Vec3[] = [[6, 6, 6], [6.96, 6, 6.2], [5.7, 6.9, 5.6]];
const document = {
  lattice: {
    matrix: [[12, 0, 0], [0, 12, 0], [0, 0, 12]],
    inverse: [[1 / 12, 0, 0], [0, 1 / 12, 0], [0, 0, 1 / 12]],
    lengths: [12, 12, 12],
    angles: [90, 90, 90],
    volume: 1728,
  },
  sites: positions.map((cartesian, at) => ({ symbol: ["O", "H", "H"][at], cartesian, fractional: [0, 0, 0] })),
  frames: { count: 3, labels: ["start", "", "end"] },
  properties: { count: 3, sites: 3, series: { energy: [-10, -9.5, -10.25], fmax: [0.01, 0.2, 0.03] } },
  source: { host: "cluster", path: "/runs/band/ci-neb/band.extxyz", sha256: "ab".repeat(32), frames: 3 },
} as unknown as SceneDocument;

const at = (site: number) => ({ site, image: [0, 0, 0] as [number, number, number], at: positions[site] });
const card = (overrides: Partial<Parameters<typeof frameCard>[0]> = {}) =>
  frameCard({ document, frame: 2, atoms: [], settings: DEFAULT_SETTINGS, defaults: DEFAULT_SETTINGS, ...overrides });

/** A Python that can read a card, or undefined on a machine that has none with the package's requirements. */
const python = [process.env.PYTHON, "python", "python3"].find((name) =>
  name && spawnSync(name, ["-c", "from cavitas.studio.frame_card import read_card"], { cwd: resolve(import.meta.dirname, "../..") }).status === 0);

describe("the frame card", () => {
  it("names the file, its digest and the frame, then what the reader needs", () => {
    expect(card({ title: "face a CI-NEB", atoms: [at(1), at(0), at(2)] })).toBe(
      [
        "cavitas frame v1",
        "file     cluster:/runs/band/ci-neb/band.extxyz",
        `sha256   ${"ab".repeat(32)}`,
        "frame    2 of 3",
        "title    face a CI-NEB",
        "label    end",
        "energy   -10.250000 eV, -0.250 eV relative to frame 0",
        "fmax     0.030 eV/Å",
        "select   #1 H, #0 O, #2 H",
        "measure  angle #1–#0–#2: 111.38°",
      ].join("\n"),
    );
  });

  it("writes the view only where it differs from the default, in the keywords View takes", () => {
    const settings = { ...DEFAULT_SETTINGS, cut: { hkl: [1, 1, 0] as Vec3, distance: 2 }, projection: "perspective" as const };
    const camera = { angles: [12, -30, 0] as Vec3, offset: [0, 0, 0] as Vec3, zoom: 1.4 };
    expect(card({ settings, camera }).split("\n").at(-1)).toBe(
      'view     camera_angles=(12, -30, 0), camera_offset=(0, 0, 0), camera_zoom=1.4, camera_projection="perspective", cut={"hkl": (1, 1, 0), "distance": 2}',
    );
    expect(card()).not.toContain("view");
  });

  it("leaves out a label that only repeats the frame number", () => {
    expect(card({ document: { ...document, frames: { ...document.frames!, labels: ["0", "1", "2"] } } })).not.toContain("label");
  });

  it("opens with how cavitas was launched, and names a file only when there is one", () => {
    const launch = { kind: "notebook" as const, host: "cluster", path: "/runs/display/turns.ipynb", code: "a = 1\nsplit(['4c64f247'], ['face a'])" };
    const lines = card({ document: { ...document, source: undefined, launch } }).split("\n");
    expect(lines.slice(0, 4)).toEqual([
      "cavitas frame v1",
      "from     notebook cluster:/runs/display/turns.ipynb",
      "cell     a = 1",
      "         split(['4c64f247'], ['face a'])",
    ]);
    expect(lines.join("\n")).not.toMatch(/^(file|sha256) /m);
    const script = { kind: "script" as const, host: "cluster", path: "/runs/show.py", line: 12, code: "cavitas.View(images)" };
    expect(card({ document: { ...document, launch: script } }).split("\n").slice(1, 4)).toEqual([
      "from     script cluster:/runs/show.py:12",
      "line     cavitas.View(images)",
      "file     cluster:/runs/band/ci-neb/band.extxyz",
    ]);
  });

  it("leaves out a zero-padded frame number and a camera moved by less than it writes", () => {
    const padded = { ...document, frames: { ...document.frames!, labels: ["00", "01", "02"] } };
    expect(card({ document: padded })).not.toContain("label");
    const camera = { angles: [0, 0.04, 0] as Vec3, offset: [-0.0066, -0.0031, 0.0033] as Vec3, zoom: 1.0012 };
    expect(card({ camera })).not.toContain("view");
    expect(card({ camera: { ...camera, zoom: 1.4 } })).toContain("view     camera_angles=(0, 0, 0), camera_offset=(0, 0, 0), camera_zoom=1.4");
  });

  it("puts the cell of a copy beside its index", () => {
    const copy = { site: 2, image: [0, 0, 1] as [number, number, number], at: [5.7, 6.9, 17.6] as Vec3 };
    expect(card({ atoms: [at(0), copy] })).toContain("select   #0 O, #2 H (cell 0 0 1)");
  });

  it.skipIf(!python && !process.env.CI)("carries the scene's layers, which cavitas.View(card) reads back as they were", () => {
    const layers = {
      anchor: {
        engineApi: "0.1.0",
        periodicity: "none",
        time: {
          mode: "static",
          data: {
            primitives: [{ id: "tube", primitive: "tube", points: [{ site: 0, image: [0, 0, 0] }, { site: 1, image: [0, 0, 0] }], radius: 0.2 }],
          },
        },
      },
    };
    // The reader opens the file a card names, so the card names one that is here.
    const folder = mkdtempSync(join(tmpdir(), "card-")), path = join(folder, "band.extxyz");
    writeFileSync(path, "3\n\nO 0 0 0\nH 1 0 0\nH 0 1 0\n");
    const source = { host: "here", path, sha256: createHash("sha256").update("3\n\nO 0 0 0\nH 1 0 0\nH 0 1 0\n").digest("hex"), frames: 3 };
    try {
      const text = card({ document: { ...document, source, layers } as unknown as SceneDocument });
      const read = execFileSync(python ?? "python", ["-c", "import json, sys\nfrom cavitas.studio.frame_card import read_card\nprint(json.dumps(read_card(sys.stdin.read()).layers))"],
        { input: text, cwd: resolve(import.meta.dirname, "../.."), encoding: "utf8" });
      expect(JSON.parse(read)).toEqual(layers);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});
