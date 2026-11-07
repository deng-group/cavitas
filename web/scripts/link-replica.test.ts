import { describe, expect, it } from "vitest";
import { Replica, FIELD, reconnectDelay, type Change, type Source } from "../src/link/replica";
import { WorkspaceOps, Refusal } from "../src/link/ops";

const file = (peer: string, path: string): Source => ({ kind: "file", peer, host: peer, path });

/** Deliver changes to a replica, returning those it took (and so would pass on). */
function deliver(to: Replica, changes: Change[]): Change[] {
  return changes.filter((change) => to.apply(change));
}

describe("a Workspace held by many peers", () => {
  it("reaches one state on every peer whatever order the changes arrive in", () => {
    const cluster = new Replica("cluster", 1000);
    const mac = new Replica("mac", 1000);
    const vanda = new Replica("vanda", 1000);
    const a = new WorkspaceOps(cluster, "w", "cloud agent").open(file("cluster", "/data/a.cif"), "a.cif").changes;
    const b = new WorkspaceOps(mac, "w", "mac person").open(file("mac", "/Users/x/b.xyz"), "b.xyz").changes;
    const all = [...a, ...b];
    deliver(cluster, b);
    deliver(mac, a);
    deliver(vanda, [...all].reverse());
    const shape = (replica: Replica) => JSON.stringify(replica.changes("w").sort((x, y) => x.field.localeCompare(y.field)).map((c) => [c.field, c.value]));
    expect(shape(cluster)).toBe(shape(mac));
    expect(shape(vanda)).toBe(shape(mac));
  });

  it("drops a change it already has, so a ring of links does not pass it round for ever", () => {
    const cluster = new Replica("cluster");
    const mac = new Replica("mac");
    const changes = new WorkspaceOps(cluster, "w").open(file("cluster", "/a.cif"), "a.cif").changes;
    expect(deliver(mac, changes)).toHaveLength(changes.length);
    expect(deliver(mac, changes)).toHaveLength(0);
    expect(deliver(cluster, changes)).toHaveLength(0);
  });

  it("keeps each side's setting when two sides change two settings at once", () => {
    const cluster = new Replica("cluster");
    const mac = new Replica("mac");
    const opened = new WorkspaceOps(cluster, "w").open(file("cluster", "/a.cif"), "a.cif");
    deliver(mac, opened.changes);
    const there = new WorkspaceOps(cluster, "w", "cloud agent").view(opened.pane, { options: { background: "#000000" } });
    const here = new WorkspaceOps(mac, "w", "mac person").view(opened.pane, { options: { stick_radius: 0.2 } });
    deliver(cluster, here);
    deliver(mac, there);
    for (const replica of [cluster, mac]) {
      const view = new WorkspaceOps(replica, "w").viewState(opened.pane);
      expect(view.options).toEqual({ background_color: "#000000", stick_radius: 0.2 });
      expect((view.set_by as Record<string, { by: string }>).background_color.by).toBe("cloud agent");
    }
  });

  it("splits, closes and focuses with the Workspace model the app uses", () => {
    const replica = new Replica("cluster");
    const ops = new WorkspaceOps(replica, "w");
    const first = ops.open(file("cluster", "/a.cif"), "a.cif").pane;
    const second = ops.split(first, "right").pane;
    let state = ops.state() as { strip: { tabs: string[] }[]; tabs: { pane: string }[]; focused: string };
    expect(state.strip).toHaveLength(1);
    expect(state.strip[0].tabs).toEqual([first, second]);
    expect(state.focused).toBe(second);
    ops.focus(first);
    expect((ops.state() as { focused: string }).focused).toBe(first);
    ops.close(second);
    state = ops.state() as typeof state;
    expect(state.tabs.map((tab) => tab.pane)).toEqual([first]);
    expect(replica.get("w", FIELD.tab(second))).toBeNull();
  });

  it("refuses by name, saying the call that fixes it", () => {
    const ops = new WorkspaceOps(new Replica("cluster"), "w");
    expect(() => ops.close("nothing")).toThrow(Refusal);
    expect(() => ops.setGroup({ distribution: "sideways" })).toThrow(/leading or normalize/);
    const tab = ops.open(file("cluster", "/a.cif"), "a.cif").pane;
    expect(() => ops.view(tab, { frame: -1 })).toThrow(/whole number/);
    expect(() => ops.view(tab, { options: { sparkle: true } })).toThrow(/not a setting/);
    expect(() => ops.view(tab, { options: { atom_scale: "big", background: "#111111" } })).toThrow(/atom_scale/);
    expect(new WorkspaceOps(ops.replica, "w").viewState(tab).options).toEqual({});
  });

  it("gives tab ids no two peers can share, and carries on counting after a restart", () => {
    const replica = new Replica("cluster");
    const ops = new WorkspaceOps(replica, "w");
    ops.open(file("cluster", "/a.cif"), "a.cif");
    ops.open(file("cluster", "/b.cif"), "b.cif");
    const again = new Replica("cluster");
    for (const change of replica.changes("w")) again.apply(change);
    again.resume("w");
    expect(again.newTab()).toBe("cluster#3");
    // Closed tabs count too: an id is never given twice.
    const closing = new Replica("cluster");
    const shut = new WorkspaceOps(closing, "w");
    const gone = shut.open(file("cluster", "/a.cif"), "a.cif").pane;
    shut.view(gone, { options: { stick_radius: 0.3 } });
    shut.close(gone);
    const after = new Replica("cluster");
    for (const change of closing.changes("w")) after.apply(change);
    after.resume("w");
    expect(after.newTab()).toBe("cluster#2");
    expect(new Replica("mac").newTab()).toBe("mac#1");
  });

  it("tries a dropped link again after 1, 3 and 10 s, then every 30 s", () => {
    expect([0, 1, 2, 3, 4, 50].map(reconnectDelay)).toEqual([1000, 3000, 10_000, 30_000, 30_000, 30_000]);
  });
});
