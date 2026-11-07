import { describe, expect, it } from "vitest";
import { clock, compare, merge, receive, tick, type Stamped } from "../src/settings/clock";

describe("the clock that orders changes across machines", () => {
  it("never runs backwards on its own peer, even when the wall clock does", () => {
    const own = clock("mac", 1000);
    const a = tick(own, 1000);
    const b = tick(own, 900);
    expect(compare(b, a)).toBeGreaterThan(0);
    expect(b).toEqual({ t: 1000, c: 2, peer: "mac" });
  });

  it("puts a change made after receiving another after it, whatever the local wall clock says", () => {
    const mac = clock("mac", 1000);
    const cluster = clock("cluster", 5000);
    const there = tick(cluster, 5000);
    receive(mac, there, 1001);
    const here = tick(mac, 1002);
    expect(compare(here, there)).toBeGreaterThan(0);
  });

  it("breaks a tie by the peer, so every peer keeps the same value", () => {
    const a: Stamped<string> = { value: "red", at: { t: 7, c: 0, peer: "cluster" } };
    const b: Stamped<string> = { value: "blue", at: { t: 7, c: 0, peer: "mac" } };
    expect(merge(a, b).value).toBe("blue");
    expect(merge(b, a).value).toBe("blue");
  });

  it("keeps the newer of two values in either order of arrival", () => {
    const old: Stamped<number> = { value: 1, at: { t: 5, c: 3, peer: "mac" } };
    const fresh: Stamped<number> = { value: 2, at: { t: 6, c: 0, peer: "cluster" } };
    expect(merge(merge(undefined, old), fresh).value).toBe(2);
    expect(merge(merge(undefined, fresh), old).value).toBe(2);
  });
});
