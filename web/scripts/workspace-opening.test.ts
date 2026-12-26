import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SettingsSchema } from "../src/settings/schema";
import type { SceneDocument } from "../src/types";
import { drawnGroups } from "../src/viewer/drawn";
import { bondsOf } from "../src/document/bonds";
import { compactEntries, entryReader, walkEntries } from "../src/viewer/compact-entries";
import type { Entry } from "../src/viewer/drawn";
import { appendBond, compactSticks, packedSticks, settleSticks, walkSticks } from "../src/viewer/compact-sticks";
import { packGroups, unpackGroups } from "../src/viewer/packed-groups";
import { atomRows, bondRows, listed } from "../src/viewer/rows";
import { groupOwner } from "../src/viewer/group-owner";
import { fractionalOf } from "../src/viewer/origin";
import { sitesOf } from "../src/document/sites";
import type { Vec3 } from "../src/types";

const fixture = JSON.parse(readFileSync(new URL("./cut.fixture.json", import.meta.url), "utf8")).document as SceneDocument;
const settings = SettingsSchema.parse({ repeat: { a: { count: 2, mode: "positive" }, b: {}, c: {} } });
const plain = (groups: ReturnType<typeof drawnGroups>["groups"]) => groups.map(group => ({
  ...group, entries: Array.from(group.entries), sticks: Array.from(group.sticks),
}));

it("grows compact bond columns without losing order, strain or foreign ends", () => {
  const sticks = compactSticks();
  const source = Array.from({ length: 3000 }, (_, at) => ({ first: at, second: at + 1,
    strain: at / 701, order: at % 4 + 1, ...(at % 11 ? {} : { endEntry: { site: at, offset: [0, 1, 2] as [number, number, number] } }) }));
  for (const stick of source) sticks.push(stick);
  const walked: typeof source = [];
  walkSticks(sticks, stick => walked.push({ ...stick }));
  expect(walked).toEqual(source.map(stick => ({ ...stick, endEntry: stick.endEntry })));
  expect(Array.from(sticks)).toEqual(source);
  expect(packedSticks(sticks)?.strain.length).toBe(3000);
});

it.each([["few", 97], ["most", 3], ["all", 1]])("keeps a document's bonds by number, with %s of them joining other places than their sites", (_, every) => {
  const count = 3000;
  const bonds = bondsOf({ bonds: { count, ends: Uint32Array.from({ length: 2 * count }, (_, at) => at % 1009), length: new Float32Array(count),
    strain: Float32Array.from({ length: count }, (_, at) => at / 701), order: Uint8Array.from({ length: count }, (_, at) => at % 5) }, crossBonds: [] });
  const sticks = compactSticks(bonds), expected: unknown[] = [];
  for (let at = 0; at < count; at += 1) {
    const bond = count - 1 - at, moved = at % every === 0;
    const first = bonds.start(bond) + (moved ? 5000 : 0), second = bonds.end(bond);
    const endEntry = at % 11 ? undefined : { site: second, offset: [0, 1, 2] as Vec3 };
    appendBond(sticks, first, second, bonds, bond, endEntry);
    expected.push({ first, second, strain: bonds.strain(bond), order: bonds.order(bond), ...(endEntry ? { endEntry } : {}) });
  }
  const before = Array.from(sticks), packed = packedSticks(sticks);
  settleSticks(sticks);
  expect(before).toEqual(expected);
  expect(Array.from(sticks)).toEqual(expected);
  expect(sticks[count]).toBeUndefined();
  expect(packedSticks(sticks)).toEqual(packed);
  const walked: unknown[] = [];
  walkSticks(sticks, (stick) => walked.push(stick.endEntry ? { ...stick } : { first: stick.first, second: stick.second, strain: stick.strain, order: stick.order }));
  expect(walked).toEqual(expected);
  expect(() => appendBond(sticks, 0, 1, bonds, 0)).toThrow("already settled");
});

it("reads atoms kept as columns as the records they were", () => {
  const offsets: Vec3[] = [[0, 0, 0], [1, 0, 0], [0, 2, 0]];
  const images = [[0, 0, 0], [1, 0, 0], [0, 1, 0]] as unknown as NonNullable<Entry["image"]>[];
  const records: Entry[] = Array.from({ length: 700 }, (_, at) => at < 600
    ? { site: at, offset: offsets[0], image: images[0], central: true }
    : { site: at * 7 % 600, offset: offsets[at % 3], image: images[at % 3], ...(at % 2 ? { completion: true } : { periodic: true }) });
  const compact = compactEntries(records.slice());
  expect(compact).not.toBe(records);
  expect(compact.length).toBe(records.length);
  expect(Array.from(compact)).toEqual(records);
  expect(compact[650].offset).toBe(records[650].offset);
  expect(compact.some((entry) => entry.periodic)).toBe(true);
  const read = entryReader(compact);
  expect({ ...read(640) }).toEqual(records[640]);
  const walked: Entry[] = [];
  walkEntries(compact, (entry, at) => { walked[at] = { ...entry }; });
  expect(walked).toEqual(records);
  const foggy = [{ site: 0, offset: offsets[0], around: 0.7 }];
  expect(compactEntries(foggy)).toBe(foggy);
});

describe.each(["triclinic", "disordered", "trajectory-envelope"])("opening columns: %s", kind => {
  const document = structuredClone(fixture);
  if (kind === "disordered" && Array.isArray(document.sites)) {
    document.sites.forEach((site, at) => {
      site.cartesian = site.cartesian.map((v, axis) => v + Math.sin(at * 3.1 + axis) * .09) as [number, number, number];
    });
  }
  if (kind === "trajectory-envelope") {
    const sites = sitesOf(document), low = sites.cartesians(), fractional = low.map(point => fractionalOf(document.lattice.inverse, point));
    document.periodicContext = { id: "run", index: 0, tracks: low.map((_, i) => i), low, high: low,
      fractionalLow: fractional.map((point, site) => point.map(v => v - .01 * (site % 5)) as Vec3),
      fractionalHigh: fractional.map((point, site) => point.map(v => v + .01 * (site % 5)) as Vec3), units: [], required: [] };
  }
  it.each([
    ["default", settings],
    ["moved window", SettingsSchema.parse({ window: { origin: [.23, -.14, .33], tolerance: .6 } })],
    ["padding", SettingsSchema.parse({ periodicContext: "manual", boundaryPadding: 5 })],
    ["no completion", SettingsSchema.parse({ completeBondsAcrossFaces: false })],
    ["no context", SettingsSchema.parse({ showPeriodicContext: false })],
  ])("preserves every atom, bond and drawing row with %s", (_, settings) => {
    const normal = drawnGroups(structuredClone(document), settings).groups;
    // Distinct documents also exercise the opening's sparse homes/adjacency, without the normal path's caches.
    const compact = drawnGroups(structuredClone(document), settings, undefined, undefined, true).groups;
    expect(plain(compact)).toEqual(plain(normal));
    expect(plain(unpackGroups(packGroups(compact)))).toEqual(plain(normal));
    for (const [at, group] of compact.entries()) {
      expect(listed(atomRows(group, document, settings))).toEqual(listed(atomRows(normal[at], document, settings)));
      const owner = (entry: Parameters<typeof groupOwner>[1]) => groupOwner(compact, entry);
      expect(listed(bondRows(group, document, settings, false, owner))).toEqual(listed(bondRows(normal[at], document, settings, false,
        entry => normal.find(g => g.entries.includes(entry)))));
    }
  });

});
