/**
 * The settings component's doors and its ledger (`spec/settings/component.md`):
 * validation that applies all or nothing, who changed what, and newest-wins
 * merging across peers through `clock.ts`.
 */
import { describe, expect, it } from "vitest";
import {
  check,
  checkValue,
  refusalText,
  SettingsLedger,
  type SettingRecord,
} from "../src/settings";

const AGENT = { side: "cluster", who: "agent astra" } as const;
const PERSON = { side: "mac", who: "Jason" } as const;

describe("validation at every door", () => {
  it("applies a record whose every value is good, parsed", () => {
    const checked = check({ atomScale: 0.7, axes: { corner: "top-right" } }, "python");
    expect(checked.ok).toBe(true);
    if (!checked.ok) return;
    expect(checked.values.atomScale).toBe(0.7);
    // Parsed through the schema, so the nested defaults are filled in.
    expect(checked.values.axes?.size).toBe(0.12);
    expect(checked.unknown).toEqual({});
  });

  it("refuses the whole record, naming each bad key and why, when one value is bad", () => {
    const checked = check({ atomScale: 0.7, rendering: "glossy", cavityTopK: "three" }, "agent");
    expect(checked.ok).toBe(false);
    if (checked.ok) return;
    expect(checked.refused.map((refusal) => refusal.key)).toEqual(["rendering", "cavityTopK"]);
    for (const refusal of checked.refused) expect(refusal.reason.length).toBeGreaterThan(0);
    expect(refusalText(checked.refused)).toMatch(/^rendering: .*; cavityTopK: /);
  });

  it("names the nested field that is wrong", () => {
    const checked = check({ repeat: { a: { count: 0, mode: "both" }, b: {}, c: {} } }, "panel");
    expect(checked.ok).toBe(false);
    if (!checked.ok) expect(checked.refused[0].reason).toMatch(/^a\.count: /);
  });

  it("refuses a key it does not know from a hand, Python or an agent", () => {
    for (const door of ["panel", "python", "agent"] as const) {
      const checked = check({ cavityTopk: 3 }, door);
      expect(checked.ok, door).toBe(false);
      if (!checked.ok) expect(checked.refused).toEqual([{ key: "cavityTopk", reason: "not a setting" }]);
    }
  });

  it("keeps a key it does not know apart from the link and a remembered record", () => {
    for (const door of ["link", "remembered"] as const) {
      const checked = check({ atomScale: 0.4, showCrossBonds: true }, door);
      expect(checked.ok, door).toBe(true);
      if (checked.ok) {
        expect(checked.values).toEqual({ atomScale: 0.4 });
        expect(checked.unknown).toEqual({ showCrossBonds: true });
      }
    }
  });

  it("refuses something that is not a record at all", () => {
    for (const record of [null, 3, "atomScale", [1, 2]]) expect(check(record, "agent").ok).toBe(false);
  });

  it("answers one value as well", () => {
    expect(checkValue("atomScale", 0.3)).toEqual({ ok: true, value: 0.3 });
    expect(checkValue("atomScale", undefined).ok).toBe(false);
    expect(checkValue("nonsense", 1).ok).toBe(false);
  });
});

describe("who changed what", () => {
  it("keeps the value, the author and the stamp, and answers why", () => {
    const mac = new SettingsLedger("mac-1", 1000);
    const result = mac.set({ atomScale: 0.8 }, PERSON, "panel", 1000);
    expect(result.ok).toBe(true);
    const why = mac.why("atomScale");
    expect(why).toMatchObject({ key: "atomScale", value: 0.8, source: "set", applied: true });
    expect(why.record).toMatchObject({ side: "mac", who: "Jason", by: "Jason on mac", at: { peer: "mac-1" } });
    expect(mac.why("fog")).toEqual({ key: "fog", value: 1, source: "default", applied: true });
  });

  it("refuses a change in whole, and remembers nothing of it", () => {
    const mac = new SettingsLedger("mac-1", 1000);
    const result = mac.set({ atomScale: 0.8, rendering: "glossy" }, AGENT, "agent", 1000);
    expect(result.ok).toBe(false);
    expect(mac.values()).toEqual({});
  });

  it("stamps one change once, and a later change later", () => {
    const mac = new SettingsLedger("mac-1", 1000);
    const first = mac.set({ atomScale: 0.8, fog: 2 }, PERSON, "panel", 1000);
    const second = mac.set({ fog: 3 }, PERSON, "panel", 1000);
    if (!first.ok || !second.ok) throw new Error("refused");
    expect(first.records.atomScale.at).toEqual(first.records.fog.at);
    expect(second.records.fog.at.c).toBeGreaterThan(first.records.fog.at.c);
  });
});

describe("merging across peers", () => {
  function linked() {
    return { mac: new SettingsLedger("mac-1", 1000), cloud: new SettingsLedger("cluster", 1000) };
  }

  it("the newest change wins, whatever order the two arrive in", () => {
    const { mac, cloud } = linked();
    const a = mac.set({ atomScale: 0.3 }, PERSON, "panel", 2000);
    const b = cloud.set({ atomScale: 0.9 }, AGENT, "agent", 3000);
    if (!a.ok || !b.ok) throw new Error("refused");
    mac.receive(b.records, 3100);
    cloud.receive(a.records, 3100);
    expect(mac.values().atomScale).toBe(0.9);
    expect(cloud.values().atomScale).toBe(0.9);
    expect(mac.why("atomScale").record?.who).toBe("agent astra");
  });

  it("breaks a tie of time and counter by the peer, the same way on both", () => {
    const { mac, cloud } = linked();
    const a = mac.set({ fog: 2 }, PERSON, "panel", 5000);
    const b = cloud.set({ fog: 4 }, AGENT, "agent", 5000);
    if (!a.ok || !b.ok) throw new Error("refused");
    mac.receive(b.records, 5000);
    cloud.receive(a.records, 5000);
    expect(mac.values().fog).toBe(cloud.values().fog);
    // "mac-1" sorts after "cluster", so the Mac's change is the newer one.
    expect(mac.values().fog).toBe(2);
  });

  it("reports what a merge changed, and nothing for an echo", () => {
    const { mac, cloud } = linked();
    const b = cloud.set({ fog: 4 }, AGENT, "agent", 3000);
    if (!b.ok) throw new Error("refused");
    expect(mac.receive(b.records, 3000).applied).toEqual({ fog: 4 });
    expect(mac.receive(b.records, 3000).applied).toEqual({});
  });

  it("a change made after receiving is newer than what was received, even behind the wall clock", () => {
    const { mac, cloud } = linked();
    const b = cloud.set({ fog: 4 }, AGENT, "agent", 9000);
    if (!b.ok) throw new Error("refused");
    mac.receive(b.records, 1000);
    const a = mac.set({ fog: 2 }, PERSON, "panel", 1000);
    if (!a.ok) throw new Error("refused");
    cloud.receive(a.records, 9000);
    expect(cloud.values().fog).toBe(2);
  });

  it("keeps and passes on a key it does not know, named as not applied", () => {
    const { mac, cloud } = linked();
    const record: SettingRecord = { value: true, at: { t: 4000, c: 0, peer: "cluster" }, by: "agent on cluster", side: "cluster", who: "agent" };
    const report = mac.receive({ showCrossBonds: record, fog: { ...record, value: 2 } }, 4000);
    expect(report.applied).toEqual({ fog: 2 });
    expect(report.notApplied).toEqual([{ key: "showCrossBonds", reason: "not a setting this build knows; kept and passed on" }]);
    expect(mac.outgoing().showCrossBonds).toEqual(record);
    expect(mac.why("showCrossBonds")).toMatchObject({ value: true, applied: false, source: "set" });
    // Passed on to a third peer unchanged.
    const report2 = cloud.receive(mac.outgoing(), 4000);
    expect(report2.notApplied.map((entry) => entry.key)).toEqual(["showCrossBonds"]);
  });

  it("never sends a machine key, and does not take one that arrives", () => {
    const { mac } = linked();
    const a = mac.set({ panelWidth: 500, fog: 2 }, PERSON, "panel", 2000);
    if (!a.ok) throw new Error("refused");
    expect(Object.keys(mac.outgoing())).toEqual(["fog"]);
    const other = new SettingsLedger("other", 1000);
    const report = other.receive(a.records, 2000);
    expect(report.applied).toEqual({ fog: 2 });
    expect(report.notApplied).toEqual([{ key: "panelWidth", reason: "stays with the machine it is set on" }]);
    expect(other.values().panelWidth).toBeUndefined();
  });

  it("takes nothing from the link when one value is refused", () => {
    const { mac } = linked();
    const at = { t: 4000, c: 0, peer: "cluster" };
    const report = mac.receive({
      fog: { value: 2, at, by: "x", side: "cluster", who: "x" },
      rendering: { value: "glossy", at, by: "x", side: "cluster", who: "x" },
    }, 4000);
    expect(report.refused?.map((refusal) => refusal.key)).toEqual(["rendering"]);
    expect(report.applied).toEqual({});
    expect(mac.values()).toEqual({});
  });

  it("refuses a record that is not stamped", () => {
    const { mac } = linked();
    const report = mac.receive({ fog: { value: 2 } as unknown as SettingRecord }, 4000);
    expect(report.refused?.[0].key).toBe("fog");
    expect(mac.values()).toEqual({});
  });

  it("three peers that see the same changes in different orders agree", () => {
    const peers = ["a", "b", "c"].map((peer) => new SettingsLedger(peer, 1000));
    const changes = peers.map((ledger, index) => {
      const result = ledger.set({ fog: index + 1, atomScale: 0.1 * (index + 1) }, PERSON, "panel", 2000 + (index % 2));
      if (!result.ok) throw new Error("refused");
      return result.records;
    });
    peers[0].receive(changes[1], 3000); peers[0].receive(changes[2], 3000);
    peers[1].receive(changes[2], 3000); peers[1].receive(changes[0], 3000);
    peers[2].receive(changes[0], 3000); peers[2].receive(changes[1], 3000);
    expect(peers[1].values()).toEqual(peers[0].values());
    expect(peers[2].values()).toEqual(peers[0].values());
  });
});
