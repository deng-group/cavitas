/**
 * The lattice box as a sliding window over the endless crystal
 * (`spec/rendering/lattice-window.md`): every atom drawn once, in the image that
 * puts its own position inside the window, as `ase.build.cut` keeps it, or, within
 * the tolerance of a face, just past the opposite face with its bonded partners;
 * none added and none hidden. A guest molecule is never split: it is drawn
 * whole, in the image its centroid is in.
 */
import { describe, expect, it } from "vitest";
import { SettingsSchema } from "../src/settings/schema";
import type { CavityDocument, SceneDocument, Settings, Vec3 } from "../src/types";
import { drawnGroups, type DrawnGroup } from "../src/viewer/drawn";
import { frameRows } from "../src/viewer/shapes";
import { markersFor } from "./cavity-parts";
import { latticeBlockCentre } from "../src/viewer/frame";
import { cellOrigin, imagesInBox, siteHomes } from "../src/viewer/origin";

const cell = SettingsSchema.parse({});
const corner = SettingsSchema.parse({ window: { origin: [-0.5, -0.5, -0.5] }, showPeriodicContext: false });
const cornerInContext = SettingsSchema.parse({ window: { origin: [-0.5, -0.5, -0.5] } });
const cornerExact = SettingsSchema.parse({ window: { origin: [-0.5, -0.5, -0.5], tolerance: 0 }, showPeriodicContext: false });
const matrix: [Vec3, Vec3, Vec3] = [[10, 0, 0], [0, 10, 0], [0, 0, 10]];

const site = (symbol: string, x: number) => ({
  symbol, cartesian: [x * 10, 2.5, 2.5] as Vec3, fractional: [x, 0.25, 0.25] as Vec3,
});

/**
 * A framework pair bonded across the stored cell's face (0.9 to 1.1), a pair
 * bonded across the corner window's face (0.45 to 0.55), and a two-atom guest
 * the corner window's face also cuts (0.48 and 0.6).
 */
function scene(): SceneDocument {
  return {
    version: 6, title: "window", lattice: {
      lengths: [10, 10, 10], angles: [90, 90, 90], matrix,
      inverse: [[0.1, 0, 0], [0, 0.1, 0], [0, 0, 0.1]], volume: 1000,
    },
    sites: [site("O", 0.1), site("O", 0.9), site("Zr", 0.45), site("Zr", 0.55), site("C", 0.48), site("O", 0.6)],
    guestIndices: [4, 5],
    bonds: [
      { start: 2, end: 3, length: 1, strain: 0 },
      { start: 4, end: 5, length: 1.2, strain: 0 },
    ],
    crossBonds: [{ start: 1, end: 0, length: 2, strain: 0, image: [1, 0, 0] }],
    copies: [], cavities: [], repeat: cell.repeat, style: {},
    guests: [{ label: "g", sites: [4, 5], center: [5.4, 2.5, 2.5], angles: [0, 0, 0], shift: [0, 0, 0], bodyOffsets: [] }],
  } as unknown as SceneDocument;
}

const x = (document: SceneDocument, group: DrawnGroup, index: number) =>
  (document.sites[group.entries[index].site].cartesian[0] + group.entries[index].offset[0]) / 10;

function drawnX(document: SceneDocument, settings = corner): number[] {
  return drawnGroups(document, settings).groups.flatMap((group) => group.entries.map((_entry, index) => x(document, group, index)))
    .sort((a, b) => a - b);
}

function joined(document: SceneDocument, settings = corner): string[] {
  return drawnGroups(document, settings).groups.flatMap((group) => group.sticks.map((stick) =>
    [group.entries[stick.first].site, (stick.endEntry ?? group.entries[stick.second]).site].sort().join("-"))).sort();
}

describe("a window at the lattice corner", () => {
  it("with no tolerance draws each atom in the image inside the window, as ASE's cut", () => {
    // The edge parts the Zr pair (0.45 and -0.45); the guest is drawn whole.
    expect(drawnX(scene(), cornerExact)).toEqual([-0.52, -0.45, -0.4, -0.1, 0.1, 0.45].map((v) => expect.closeTo(v)));
    expect(joined(scene(), cornerExact)).toEqual(["0-1", "4-5"]);
  });

  it("draws a guest the face parts whole, on its centroid's side", () => {
    // C 0.48 and O 0.6 have their centroid, 0.54, past the face at 0.5: both
    // are drawn one cell back (above). C 0.48 and O 0.51 have it inside, at
    // 0.495: both are drawn where they stand, the O 0.01 past the face.
    const document = scene();
    document.sites[5] = site("O", 0.51);
    expect(drawnX(document, cornerExact)).toContainEqual(expect.closeTo(0.51));
    expect(drawnX(document, cornerExact)).toContainEqual(expect.closeTo(0.48));
    expect(joined(document, cornerExact)).toEqual(["0-1", "4-5"]);
  });

  it("joins a parted pair across the face within the tolerance, every atom still once", () => {
    // Zr 0.45 and C 0.48 stand within 1 A of the high face: each is drawn one
    // cell back, at -0.55 and -0.52, beside the partner the face parted it from.
    expect(drawnX(scene())).toEqual([-0.55, -0.52, -0.45, -0.4, -0.1, 0.1].map((v) => expect.closeTo(v)));
    expect(joined(scene())).toEqual(["0-1", "2-3", "4-5"]);
  });

  it("keeps an atom with no bond at all", () => {
    const document = scene();
    document.sites.push(site("Ar", 0.3));
    expect(drawnX(document)).toHaveLength(7);
    expect(drawnX(document)).toContainEqual(expect.closeTo(0.3));
  });

  it("draws the stored cell by the same rule: the crop, and one layer of periodic context", () => {
    const document = scene();
    // The O pair is bonded across the face (0.9 to 1.1). The O at 0.9 stands
    // within 1 A of the face, so the crop draws it at -0.1, beside its partner.
    expect(drawnX(document, SettingsSchema.parse({ showPeriodicContext: false })))
      .toEqual([-0.1, 0.1, 0.45, 0.48, 0.55, 0.6].map((v) => expect.closeTo(v)));
    // With no tolerance the face parts them, and periodic context draws the far
    // O on each side, and nothing else.
    const exact = SettingsSchema.parse({ window: { tolerance: 0 } });
    expect(drawnGroups(document, exact).groups.filter((group) => group.central).flatMap((group) => group.entries)).toHaveLength(6);
    expect(drawnX(document, exact)).toEqual([-0.1, 0.1, 0.45, 0.48, 0.55, 0.6, 0.9, 1.1].map((v) => expect.closeTo(v)));
  });

  it("places a sequence by the frame it is given, not by the middle of its travel", () => {
    const document = scene();
    const low = document.sites.map((s) => [...s.fractional] as Vec3);
    const high = document.sites.map((s) => [...s.fractional] as Vec3);
    low[2][0] = 0.3;
    high[2][0] = 0.8;
    document.periodicContext = {
      id: "run", index: 0, tracks: document.sites.map((_s, i) => i),
      low: low.map((p) => p.map((v) => v * 10) as Vec3), high: high.map((p) => p.map((v) => v * 10) as Vec3),
      fractionalLow: low, fractionalHigh: high, units: [[4, 5]], required: [],
    };
    // Zr 2 stands at 0.45 in this frame, inside [-0.5, 0.5), whatever its travel.
    expect(siteHomes(document, cornerExact)![2]).toEqual([0, 0, 0]);
  });

  it("draws an atom on the window's face once", () => {
    const document = scene();
    document.sites.push(site("H", 0.5));
    const at = document.sites.map((s) => [...s.fractional] as Vec3);
    document.periodicContext = {
      id: "still", index: 0, tracks: document.sites.map((_s, i) => i),
      low: document.sites.map((s) => s.cartesian), high: document.sites.map((s) => s.cartesian),
      fractionalLow: at, fractionalHigh: at, units: [[4, 5]], required: [],
    };
    const entries = drawnGroups(document, corner).groups.flatMap((group) => group.entries);
    expect(entries.filter((entry) => entry.site === 6)).toHaveLength(1);
  });

  it("draws the cell edges from the window's corner", () => {
    const { edges } = frameRows(scene(), SettingsSchema.parse({ window: { origin: [-0.5, -0.5, -0.5] }, showUnitCell: true }),
      drawnGroups(scene(), corner).cells, scene().sites.map((s) => s.cartesian));
    const xs = edges.flatMap((edge) => [edge.start[0], edge.end[0]]);
    expect(Math.min(...xs)).toBe(-5);
    expect(Math.max(...xs)).toBe(5);
  });

  it("moves a cavity marker into the window, with copies across its faces", () => {
    const document = scene();
    const cavity = (at: number, boundaryImages: number[][]) => ({
      index: 0, label: "A", group: "A", family: 0, sizeGroup: 0, radius: 1, diameter: 2,
      fractional: [at, 0.25, 0.25], cartesian: [at * 10, 2.5, 2.5], planeOffset: [0, 0, 0],
      boundaryImages, color: "#f00", occupied: false,
    }) as unknown as CavityDocument;
    const cells = drawnGroups(document, corner).cells;
    const centres = (shape: CavityDocument) =>
      markersFor(shape, document, corner, undefined, cells).map((marker) => marker.center);
    expect(centres(cavity(0.9, [[-1, 0, 0]]))).toEqual([[-1, 2.5, 2.5]]);
    expect(centres(cavity(0.45, []))).toEqual([[4.5, 2.5, 2.5], [-5.5, 2.5, 2.5]]);
  });

  it("centres the camera's lattice block on the corner", () => {
    expect(latticeBlockCentre(matrix, [[0, 0, 0]], [-0.5, -0.5, -0.5])).toEqual([0, 0, 0]);
    expect(latticeBlockCentre(matrix, [[0, 0, 0]])).toEqual([5, 5, 5]);
  });
});

describe("the tolerance, whatever order the sites come in", () => {
  // A row of carbons along a in a 10 A cell, the box from -0.5: x 0.45 stands
  // 0.5 A inside the high face, 0.55 is drawn at -0.45, 0.5 A inside the low.
  const row = (xs: number[], bonds: [number, number][], image?: [number, number, number][]) => ({
    ...scene(), sites: xs.map((value) => site("C", value)), guestIndices: [], guests: [],
    bonds: bonds.map(([start, end]) => ({ start, end, length: 1, strain: 0 })),
    crossBonds: (image ?? []).map(([start, end, hop]) => ({ start, end, length: 1, strain: 0, image: [hop, 0, 0] })),
  }) as unknown as SceneDocument;
  const box = SettingsSchema.parse({ window: { origin: [-0.5, 0, 0], tolerance: 1 } });
  const placedX = (document: SceneDocument) => siteHomes(document, box).map((home, index) => document.sites[index].fractional[0] + home[0]);

  it("puts a parted pair on the same side, the same side whichever is listed first", () => {
    const rounded = (values: number[]) => values.map((value) => Math.round(value * 100) / 100).sort((a, b) => a - b);
    const forward = rounded(placedX(row([0.45, 0.55], [[0, 1]])));
    expect(forward).toEqual([-0.55, -0.45]);
    expect(rounded(placedX(row([0.55, 0.45], [[0, 1]])))).toEqual(forward);
  });

  it("leaves no atom that could join more of its partners by moving across", () => {
    const document = row([0.55, 0.45, 0.45, 0.55, 0.55], [[0, 1], [1, 2], [1, 3], [2, 3], [2, 4], [3, 4]]);
    const homes = siteHomes(document, box);
    const held = (site: number, at: number) => document.bonds!.filter((bond) => bond.start === site || bond.end === site)
      .filter((bond) => homes[bond.start === site ? bond.end : bond.start][0] === at).length;
    document.sites.forEach((_site, index) => {
      const other = document.sites[index].fractional[0] > 0.5 ? (homes[index][0] === -1 ? 0 : -1) : (homes[index][0] === 0 ? -1 : 0);
      expect(held(index, homes[index][0])).toBeGreaterThanOrEqual(held(index, other));
    });
    expect(held(0, homes[0][0])).toBeGreaterThan(0);
  });

  it("is not moved by a bond to its own image, which one atom drawn once can never close", () => {
    const document = row([0.45], [], [[0, 0, 1]]);
    expect(siteHomes(document, box)[0]).toEqual([0, 0, 0]);
  });
});

describe("periodic context around a moved window", () => {
  it("adds nothing to a single structure: the window draws what is inside it either way", () => {
    expect(drawnX(scene(), cornerInContext)).toEqual(drawnX(scene(), corner));
    expect(joined(scene(), cornerInContext)).toEqual(joined(scene(), corner));
  });

  it("lays a sequence out once: every image any frame's crop shows, from the first frame to the last", () => {
    // O 1 walks from 0.9 (drawn at -0.1, one cell back) to 0.25 (drawn where it
    // stands): its crop is one image at the first frame and another at the last,
    // and periodic context draws both throughout. With it off, the crop alone.
    const document = scene();
    const first = document.sites.map((s) => s.cartesian);
    const last = first.map((p, i) => (i === 1 ? [p[0] - 6.5, p[1], p[2]] as Vec3 : p));
    const keys = (settings: typeof corner, frames?: Iterable<Vec3[]>, sites = first) =>
      drawnGroups({ ...document, sites: document.sites.map((s, i) => ({ ...s, cartesian: sites[i] })) }, settings, frames)
        .groups.flatMap((group) => group.entries).map((entry) => `${entry.site}:${entry.image}`).sort();
    const laid = keys(cornerInContext, [first, last]);
    for (const sites of [first, last]) for (const key of keys(corner, undefined, sites)) expect(laid).toContain(key);
    expect(laid.filter((key) => key.startsWith("1:"))).toHaveLength(2);
    expect(keys(corner, [first, last])).toEqual(keys(corner));
    // Read one at a time into the same points, as a run's frames are.
    const read = function* () { const points = first.map((p) => [...p] as Vec3); for (const frame of [first, last]) { frame.forEach((p, i) => points[i].splice(0, 3, ...p)); yield points; } };
    expect(keys(cornerInContext, read())).toEqual(laid);
  });
});

describe("a guest lying in a face", () => {
  // A CO2 in the plane a = 0, as a band's guest stands to float noise: its atoms
  // 1e-5 of a cell either side of the face, and at the second frame all past it.
  const carbonAndOxygens = (x: readonly number[]): SceneDocument => ({
    ...scene(), guests: [], guestIndices: [0, 1, 2],
    sites: [[x[0], 5, 5], [x[1], 5, 6.17], [x[2], 5, 3.83]].map((cartesian, index) => ({
      symbol: index ? "O" : "C", cartesian: cartesian as Vec3, fractional: cartesian.map((v) => v / 10) as Vec3 })),
    bonds: [{ start: 0, end: 1, length: 1.17, strain: 0 }, { start: 0, end: 2, length: 1.17, strain: 0 }],
    crossBonds: [],
  } as unknown as SceneDocument);
  const frames = [[1e-4, -1e-4, 1e-4], [-2e-4, -2e-4, -2e-4]].map((x) => carbonAndOxygens(x).sites.map((s) => s.cartesian));

  it("is drawn once, whole, in one image at every frame, periodic context on", () => {
    for (const frame of [0, 1]) {
      const { groups } = drawnGroups(carbonAndOxygens(frames[frame].map((p) => p[0])), cell, frames);
      expect(groups.flatMap((group) => group.entries).map((entry) => `${entry.site}@${entry.image}`).sort())
        .toEqual(["0@0,0,0", "1@0,0,0", "2@0,0,0"]);
      expect(groups.flatMap((group) => group.sticks)).toHaveLength(2);
    }
  });

  const imagesUnder = (guests: unknown) => {
    const settings = SettingsSchema.parse({ window: { guests }, showPeriodicContext: false });
    return drawnGroups(carbonAndOxygens(frames[0].map((p) => p[0])), settings, frames).groups
      .flatMap((group) => group.entries).map((entry) => `${entry.site}@${entry.image}`).sort();
  };

  it("is drawn on the high face, or a chosen whole cell on, when window.guests says so", () => {
    expect(imagesUnder([{ side: "high" }])).toEqual(["0@1,0,0", "1@1,0,0", "2@1,0,0"]);
    expect(imagesUnder([{ image: [0, -1, 0] }])).toEqual(["0@0,-1,0", "1@0,-1,0", "2@0,-1,0"]);
    expect(imagesUnder([{ side: "high", image: [0, 0, 1] }])).toEqual(["0@1,0,1", "1@1,0,1", "2@1,0,1"]);
  });

  it("follows the last rule naming one of its sites, and none naming another guest", () => {
    expect(imagesUnder([{ side: "high" }, { sites: [1], side: "low" }])).toEqual(["0@0,0,0", "1@0,0,0", "2@0,0,0"]);
    expect(imagesUnder([{ sites: [7], side: "high" }])).toEqual(["0@0,0,0", "1@0,0,0", "2@0,0,0"]);
  });
});

describe("a guest copied by periodic context", () => {
  it("is copied whole when the padding reaches one of its atoms", () => {
    // O 0.03, C 0.147, O 0.264 along a: a 1 A shell past the high face reaches
    // only the first O's copy at 1.03, and completion only its C.
    const document = {
      ...scene(), guests: [], guestIndices: [0, 1, 2],
      sites: [["O", 0.3], ["C", 1.47], ["O", 2.64]].map(([symbol, x]) => ({
        symbol, cartesian: [x, 5, 5] as Vec3, fractional: [Number(x) / 10, 0.5, 0.5] as Vec3 })),
      bonds: [{ start: 0, end: 1, length: 1.17, strain: 0 }, { start: 1, end: 2, length: 1.17, strain: 0 }],
      crossBonds: [],
    } as unknown as SceneDocument;
    const padded = SettingsSchema.parse({ periodicContext: "manual", boundaryPadding: 1 });
    // Padding is a sequence's: a single frame has no periodic context (2026-11-06), so it is laid out as two frames.
    const still = document.sites.map((site) => site.cartesian);
    const copies = drawnGroups(document, padded, [still, still]).groups.flatMap((group) => group.entries)
      .filter((entry) => entry.image!.some((value) => value !== 0)).map((entry) => `${entry.site}@${entry.image}`).sort();
    expect(copies).toEqual(["0@1,0,0", "1@1,0,0", "2@1,0,0"]);
  });
});

describe("a single frame", () => {
  it("completes the bonds a face cuts, and pads nothing with auto coverage, which has no run to cover", () => {
    // O 0.7-O 0.3 | C 9.9-O 9.5 along a 10 A cell: each end of the C-O bond across the high face stays home with its
    // own neighbour, so only completion draws that bond: the O's copy at 1,0,0 and the C's at -1,0,0.
    const document = {
      ...scene(), guests: [], guestIndices: [],
      sites: [["O", 0.3], ["C", 9.9], ["O", 9.5], ["O", 0.7]].map(([symbol, x]) => ({
        symbol, cartesian: [x, 5, 5] as Vec3, fractional: [Number(x) / 10, 0.5, 0.5] as Vec3 })),
      bonds: [{ start: 1, end: 2, length: 0.4, strain: 0 }, { start: 0, end: 3, length: 0.4, strain: 0 }],
      crossBonds: [{ start: 1, end: 0, length: 0.4, strain: 0, image: [1, 0, 0] }],
    } as unknown as SceneDocument;
    const added = (settings: Settings) => drawnGroups(document, settings).groups.flatMap((group) => group.entries)
      .filter((entry) => entry.image!.some((value) => value !== 0)).map((entry) => `${entry.site}@${entry.image}`).sort();
    expect(added(SettingsSchema.parse({}))).toContain("0@1,0,0");
    expect(added(SettingsSchema.parse({}))).toEqual(added(SettingsSchema.parse({ boundaryPadding: 3 })));
    expect(added(SettingsSchema.parse({ completeBondsAcrossFaces: false }))).toEqual([]);
  });

  it("pads within the padding with manual coverage, leaving guests out unless asked", () => {
    // O 0.3, C 9.9, O 9.5, O 0.7 along a 10 A cell; the O at 9.5 is a guest.
    const document = {
      ...scene(), guests: [], guestIndices: [2],
      sites: [["O", 0.3], ["C", 9.9], ["O", 9.5], ["O", 0.7]].map(([symbol, x]) => ({
        symbol, cartesian: [x, 5, 5] as Vec3, fractional: [Number(x) / 10, 0.5, 0.5] as Vec3 })),
      bonds: [], crossBonds: [],
    } as unknown as SceneDocument;
    const added = (settings: Settings) => drawnGroups(document, settings).groups.flatMap((group) => group.entries)
      .filter((entry) => entry.image!.some((value) => value !== 0)).map((entry) => `${entry.site}@${entry.image}`).sort();
    const on = { showPeriodicContext: true, periodicContext: "manual", boundaryPadding: 1, showGuestPeriodicContext: false };
    expect(added(SettingsSchema.parse(on))).toEqual(["0@1,0,0", "1@-1,0,0", "3@1,0,0"]);
    expect(added(SettingsSchema.parse({ ...on, showGuestPeriodicContext: true }))).toEqual(["0@1,0,0", "1@-1,0,0", "2@-1,0,0", "3@1,0,0"]);
    expect(added(SettingsSchema.parse({ ...on, boundaryPadding: 0.2 }))).toEqual(["1@-1,0,0"]);
    expect(added(SettingsSchema.parse({ ...on, showPeriodicContext: false }))).toEqual([]);
  });
});

describe("the copy that stands in the box", () => {
  const settings = SettingsSchema.parse({});
  /** Every site moved `cells` along the first vector, as a run's own places go. */
  const gone = (cells: number) => Float64Array.from(scene().sites.flatMap(({ cartesian: [first, second, third] }: { cartesian: Vec3 }) => [first + 10 * cells, second, third]));

  it("is named for places any number of cells away, a guest's atoms by one image", () => {
    const here = imagesInBox(scene(), settings, gone(0)), far = imagesInBox(scene(), settings, gone(-7));
    // The first two stand at the tolerance itself, where rounding says which face they are drawn by.
    expect([2, 3, 4, 5].map((site) => far[site][0] - here[site][0])).toEqual([7, 7, 7, 7]);
    const guest = imagesInBox(scene(), settings, gone(3.45));
    expect(guest[4]).toEqual([-3, 0, 0]);
    expect(guest[5]).toEqual(guest[4]);
  });

  it("is the run's own copy in a frame of a run whose cell changes, but for a body that travels", () => {
    const frame = scene();
    const points = frame.sites.map(({ fractional }: { fractional: Vec3 }) => fractional);
    frame.periodicContext = { id: "run-1", index: 3, tracks: [0, 1, 2, 3, 4, 5], units: [], required: [], low: [], high: [],
      fractionalLow: points, fractionalHigh: points, travels: [[4, 5]] };
    const images = imagesInBox(frame, settings, gone(2));
    expect(images[0]).toEqual([0, 0, 0]);
    expect(images[4]).toEqual([-2, 0, 0]);
  });
});

describe("a window slid from its anchor", () => {
  const slid = SettingsSchema.parse({ window: { origin: [-0.5, 0, 0], offset: [0.2, 0, 0] } });

  it("starts at origin + offset", () => {
    cellOrigin(slid).forEach((value, axis) => expect(value).toBeCloseTo([-0.3, 0, 0][axis]));
    for (const value of drawnX(scene(), slid)) {
      expect(value).toBeGreaterThanOrEqual(-0.3);
      expect(value).toBeLessThan(0.7);
    }
  });

  it("gives each window its own homes for one document", () => {
    const document = scene();
    const atCorner = siteHomes(document, corner)!.map((home) => home[0]);
    const atSlid = siteHomes(document, slid)!.map((home) => home[0]);
    expect(atSlid).not.toEqual(atCorner);
    expect(siteHomes(document, corner)!.map((home) => home[0])).toEqual(atCorner);
  });

  it("is refused unless every point is three numbers, and refuses extend", () => {
    expect(() => SettingsSchema.parse({ window: { origin: [0.2, 0.5] } })).toThrow();
    expect(() => SettingsSchema.parse({ window: { offset: [0, 0, 0, 0] } })).toThrow();
    expect(() => SettingsSchema.parse({ window: { extend: 1.05 } })).toThrow();
    expect(() => SettingsSchema.parse({ window: { tolerance: -1 } })).toThrow();
  });
});
