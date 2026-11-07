import { afterEach, describe, expect, it, vi } from "vitest";
import { createStore } from "zustand/vanilla";
import { whenExact } from "../src/state/playback";

const drawn = (preview: boolean) => createStore(() => ({ preview, index: 1285 }));

afterEach(() => vi.useRealTimers());

describe("a picture of a fetched frame waits for the frame to be exact", () => {
  it("goes ahead at once when the picture drawn is exact", async () => {
    await expect(whenExact(drawn(false), 10)).resolves.toBeUndefined();
  });

  it("waits while the picture is a preview, and goes ahead once it is exact", async () => {
    vi.useFakeTimers();
    const store = drawn(true);
    let taken = false;
    const waiting = whenExact(store, 60_000).then(() => (taken = true));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(taken).toBe(false);
    store.setState({ preview: false });
    await waiting;
    expect(taken).toBe(true);
  });

  it("is refused after its wait, naming the frame and why", async () => {
    vi.useFakeTimers();
    const waiting = whenExact(drawn(true), 60_000);
    const refused = expect(waiting).rejects.toThrow(/Frame 1285 is still a preview after 60 s: not all of its pieces have arrived/);
    await vi.advanceTimersByTimeAsync(60_000);
    await refused;
  });
});
