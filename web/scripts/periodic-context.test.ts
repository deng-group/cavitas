import { describe, expect, it } from "vitest";
import { SettingsSchema } from "../src/settings/schema";
import type { SceneDocument, Vec3 } from "../src/types";
import { drawnGroups, groupOpacity } from "../src/viewer/drawn";
import { bondRows } from "../src/viewer/rows";
import { contextPrimitives } from "../src/lib/context-export";
import { memberStep } from "../src/viewer/step";
import { morphedCoordinates, turnBy, turnPoint } from "../src/viewer/rigid";
import { resolveSettings } from "../src/state/defaults";
import { settingsSnippet } from "../src/lib/snippet";
import { sceneIdentity } from "../src/state/scene-key";
import { copyOpacity } from "../src/lib/draw-style";

const settings = SettingsSchema.parse({});
function document(index = 0): SceneDocument {
  return {
    version: 6, title: "moving guest", lattice: {
      lengths: [10, 10, 10], angles: [90, 90, 90],
      matrix: [[10, 0, 0], [0, 10, 0], [0, 0, 10]],
      inverse: [[.1, 0, 0], [0, .1, 0], [0, 0, .1]],
    },
    sites: [0, 1].map(i => ({ symbol: "C", cartesian: [8 + i + index * 2, 5, 5], fractional: [.8 + i * .1, .5, .5] })),
    guestIndices: [0, 1], bonds: [{ start: 0, end: 1, length: 1, strain: 0 }],
    crossBonds: [], copies: [], cavities: [], guests: [], repeat: settings.repeat, style: {},
    periodicContext: { id: "same-run", index, tracks: [0, 1],
      low: [[7, 4, 4], [7, 4, 4]], high: [[13, 6, 6], [13, 6, 6]],
      fractionalLow: [[.7, .4, .4], [.7, .4, .4]],
      fractionalHigh: [[1.3, .6, .6], [1.3, .6, .6]], units: [[0, 1]], required: [],
      incoming: index ? { mapping: [0, 1], turns: [], step: {
        rung: "displacement", matched: 2, arrived: 0, departed: 0, worst: 2, note: "", describe: "whole molecule",
      } } : null,
    },
  } as SceneDocument;
}
const identities = (d: SceneDocument, s = settings) => drawnGroups(d, s).groups.flatMap(g =>
  g.entries.map(e => `${d.periodicContext!.tracks[e.site]}:${e.image!.join(",")}`)).sort();

describe("fixed periodic context", () => {
  it("uses the same shortest quaternion arc for either sign and non-unit input", () => {
    // +270 degrees must interpolate as -90 degrees, whose midpoint is -45.
    const q = [-Math.SQRT1_2, 0, 0, Math.SQRT1_2];
    for (const scale of [1, -1, 2]) {
      const point = turnPoint(turnBy(q.map(v => v * scale), .5), [1, 0, 0], [0, 0, 0]);
      expect(point[0]).toBeCloseTo(Math.SQRT1_2, 10);
      expect(point[1]).toBeCloseTo(-Math.SQRT1_2, 10);
    }
  });
  it("restores scene coverage without overriding explicit Python settings", () => {
    const d = document();
    const remembered = { enabled: true, shared: { settings: {} }, snapshot: {
      at: 1, periodic: { periodicContext: "manual" as const, boundaryPadding: 3 },
    } };
    expect(resolveSettings(d, remembered).boundaryPadding).toBe(3);
    expect(resolveSettings({ ...d, style: { boundaryPadding: 1 } }, remembered).boundaryPadding).toBe(1);
    expect(resolveSettings(d, { ...remembered, snapshot: null }).periodicContext).toBe("auto");
    const snippet = settingsSnippet(resolveSettings(d, remembered), settings);
    expect(snippet).toContain('periodic_context="manual"');
    expect(snippet).toContain('boundary_padding=3');
    expect(sceneIdentity(d)).not.toBe(sceneIdentity({ ...d,
      periodicContext: { ...d.periodicContext!, id: "another-band" } }));
  });
  it("retains exactly the same unique copies on arbitrary frame jumps", () => {
    const keys = identities(document());
    expect(keys).toContain("0:-1,0,0");
    expect(new Set(keys).size).toBe(keys.length);
    for (const index of [1, 2, 0, 2, 1]) expect(identities(document(index))).toEqual(keys);
  });
  it("deduplicates context against explicit neighbouring cells", () => {
    const s = SettingsSchema.parse({ repeat: { a: { count: 2, mode: "negative" }, b: {}, c: {} } });
    const keys = identities(document(), s);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.filter(k => k === "0:-1,0,0")).toHaveLength(1);
  });
  it("manual padding changes the fixed union, never its per-frame membership", () => {
    const s = SettingsSchema.parse({ periodicContext: "manual", boundaryPadding: 5 });
    expect(identities(document(), s).length).toBeGreaterThan(identities(document()).length);
    expect(identities(document(2), s)).toEqual(identities(document(), s));
  });
  it("switches supplemental context independently of repeated cells", () => {
    const s = SettingsSchema.parse({
      showPeriodicContext: false,
      repeat: { a: { count: 2, mode: "negative" }, b: {}, c: {} },
    });
    const { groups } = drawnGroups(document(), s);
    expect(groups.some(group => group.context)).toBe(false);
    expect(groups.flatMap(group => group.entries).every(entry => !entry.completion)).toBe(true);
    expect(groups.some(group => !group.central)).toBe(true);
  });
  it("leaves the guests out of the context layer while the framework keeps it", () => {
    const d = { ...document(), guestIndices: [0] };
    const s = SettingsSchema.parse({ showGuestPeriodicContext: false });
    const kept = identities(d, s);
    expect(kept).not.toContain("0:-1,0,0");
    expect(kept).toContain("1:-1,0,0");
    expect(identities(d)).toContain("0:-1,0,0");
    expect(drawnGroups(d, s).groups.some(group => group.context && group.guest)).toBe(false);
    expect(settingsSnippet(s, settings)).toContain("show_guest_periodic_context=False");
  });
  it("draws boundary copies at the context opacity alone, apart from a part's own", () => {
    const s = SettingsSchema.parse({
      guestOpacity: 0.7,
      periodicGuestOpacity: 0.2,
      periodicContextOpacity: 1,
    });
    const { groups } = drawnGroups(document(), s);
    const context = groups.find(group => group.context)!;
    expect(context.guest).toBe(true);
    expect(groupOpacity(s, document(), context)).toBeCloseTo(0.7);
    expect(groupOpacity({ ...s, periodicContextOpacity: 0.5 }, document(), context)).toBeCloseTo(0.35);

    const framework = { ...document(), guestIndices: [] };
    const frameworkContext = drawnGroups(framework, s).groups.find(group => group.context)!;
    expect(frameworkContext.guest).toBe(false);
    expect(groupOpacity(s, framework, frameworkContext)).toBe(s.frameworkOpacity);

    const faded = { ...s, periodicContextOpacity: 0.4 };
    expect(groupOpacity(faded, framework, frameworkContext)).toBe(s.frameworkOpacity * 0.4);

    const neighboursHidden = { ...s, periodicGuestOpacity: 0 };
    expect(copyOpacity(neighboursHidden, document(), context)).toBe(1);

    const namedFramework = {
      ...framework,
      parts: [{ name: "selected", sites: [0, 1], style: { periodicOpacity: 0 } }],
    };
    const namedContext = drawnGroups(namedFramework, s).groups.find(group => group.context)!;
    expect(namedContext.part).toBe("selected");
    expect(groupOpacity(s, namedFramework, namedContext)).toBe(0);
    expect(copyOpacity(s, namedFramework, namedContext)).toBe(0);
  });
  it("draws bonds inside the supplemental complete molecule and exports all its atoms", () => {
    const d = document();
    const { groups } = drawnGroups(d, settings);
    expect(groups.reduce((n, g) => n + bondRows(g, d, settings).length, 0)).toBe(2);
    const shapes = contextPrimitives(d, settings, d.sites.map(s => s.cartesian), {});
    expect(shapes.filter(s => !s.end)).toHaveLength(4);
  });
  it("consumes Python correspondence for forward and reverse translation over 1.5 Å", () => {
    const a = document(), b = document(1);
    for (const [before, after] of [[a, b], [b, a]]) {
      const step = memberStep(before, after, before.sites.map(s => s.cartesian), after.sites.map(s => s.cartesian));
      expect(step.step.rung).not.toBe("none");
      expect(Math.abs(step.to[0][0] - step.from[0][0])).toBe(2);
    }
    const c = document(2);
    expect(memberStep(a, c, a.sites.map(s => s.cartesian), c.sites.map(s => s.cartesian)).step.rung).toBe("none");
  });
  it("rigid interpolation reaches slightly deformed endpoints without snapping", () => {
    const a: Vec3[] = [[-1, 0, 0], [1, 0, 0]], b: Vec3[] = [[2, -1.01, 0], [2, 1.01, 0]];
    const turn = { sites: [0, 1], quaternion: [Math.SQRT1_2, 0, 0, Math.SQRT1_2], start: [0, 0, 0], end: [2, 0, 0] };
    const result = morphedCoordinates(a, b, 1, [turn]);
    result.forEach((point, i) => point.forEach((v, axis) => expect(v).toBeCloseTo(b[i][axis], 10)));
    const reversed = { ...turn, start: turn.end, end: turn.start,
      quaternion: turn.quaternion.map((v, i) => i ? -v : v) };
    for (const phase of [.1, .5, .9]) {
      const forward = morphedCoordinates(a, b, phase, [turn]);
      const backward = morphedCoordinates(b, a, 1 - phase, [reversed]);
      forward.forEach((p, i) => p.forEach((v, axis) => expect(v).toBeCloseTo(backward[i][axis], 10)));
    }
  });
});
