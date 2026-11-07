import { describe, expect, it } from "vitest";
import { SettingsSchema } from "../src/settings/schema";
import { settingEffects } from "../src/panels/Effects";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { loadingSaid, LoadingSpinner, progressSaid } from "../src/panels/Buffering";

const listed = (patch: Record<string, unknown>) =>
  Object.entries(settingEffects(SettingsSchema.parse(patch))).filter(([, said]) => said !== null).map(([key]) => key);

describe("what the effects badge lists of the settings", () => {
  it("lists periodic context alone at the defaults, since it is on by default", () => {
    expect(listed({})).toEqual(["context"]);
  });

  it("leaves periodic context out for a single frame, which draws none", () => {
    expect(settingEffects(SettingsSchema.parse({}), false).context).toBeNull();
  });

  it("lists nothing with periodic context off and the stored box", () => {
    expect(listed({ showPeriodicContext: false })).toEqual([]);
  });

  it("lists a cut, naming its plane", () => {
    expect(listed({ showPeriodicContext: false, cut: { hkl: [0.017, -0.016, 1], distance: 5.9 } })).toEqual(["cut"]);
    expect(settingEffects(SettingsSchema.parse({ cut: { hkl: [0.017, -0.016, 1], distance: 5.9 } })).cut).toContain("(0.02 -0.02 1) at 5.90 Å");
  });

  it("lists a box moved in any field, and not the stored one", () => {
    for (const window of [
      { origin: [0.5, 0, 0], offset: [0, 0, 0], tolerance: 1 },
      { origin: [0, 0, 0], offset: [0, 0.25, 0], tolerance: 1 },
      { origin: [0, 0, 0], offset: [0, 0, 0], tolerance: 0 },
    ]) expect(listed({ showPeriodicContext: false, window })).toEqual(["box"]);
    expect(listed({ showPeriodicContext: false, window: { origin: [0, 0, 0], offset: [0, 0, 0], tolerance: 1 } })).toEqual([]);
  });
});

describe("the loading ring", () => {
  it("says how far it is and how fast frames arrive", () => {
    expect(loadingSaid(0.421, 3.14e6)).toBe("Loading view — 42.1 % · 3.1 MB/s");
    expect(loadingSaid(1.2, 4.2e4)).toBe("Loading view — 100 % · 42 kB/s");
  });

  it("uses a regular spinner without a wavy progress path", () => {
    const markup = renderToStaticMarkup(createElement(LoadingSpinner));
    expect(markup).toContain('data-ring="spinner"');
    expect(markup).not.toContain("<animate");
    expect(markup).not.toContain('data-ring="wave"');
  });

  it("draws known cavity progress without rotation and preserves accessible counts", () => {
    const markup = renderToStaticMarkup(createElement(LoadingSpinner, { purposes: [
      { key: "cavities", said: "Cavities: 16 of 80 frames searched", progress: { done: 16, total: 80 } },
    ] }));
    expect(markup).toContain('data-ring="progress"');
    expect(markup).toContain('stroke-dasharray="0.2 1"');
    expect(markup).toContain('role="progressbar"');
    expect(markup).toContain('aria-valuemin="0"');
    expect(markup).toContain('aria-valuemax="80"');
    expect(markup).toContain('aria-valuenow="16"');
    expect(markup).not.toContain("loading-spinner");
  });

  it("keeps simultaneous purposes named and measures the first known fraction", () => {
    const markup = renderToStaticMarkup(createElement(LoadingSpinner, { purposes: [
      { key: "view", said: "Loading view" },
      { key: "cavities", said: "Cavities: 16 of 80 frames searched", progress: { done: 16, total: 80 } },
    ] }));
    expect(markup).toContain('aria-valuetext="Loading view; Cavities: 16 of 80 frames searched"');
    expect(markup).toContain('data-ring="progress"');
  });

  it("leaves an unknown amount indeterminate and clamps a completed count", () => {
    const unknown = renderToStaticMarkup(createElement(LoadingSpinner, { purposes: [
      { key: "cache", said: "Preparing cache…", progress: { done: 0, total: 0 } },
    ] }));
    expect(unknown).toContain('data-ring="spinner"');
    expect(unknown).not.toContain("aria-valuenow");
    const complete = renderToStaticMarkup(createElement(LoadingSpinner, { purposes: [
      { key: "cache", said: "Cached", progress: { done: 90, total: 80 } },
    ] }));
    expect(complete).toContain('aria-valuenow="80"');
  });
});


describe("cache progress below one percent", () => {
  it("distinguishes positive whole-run progress from zero", () => {
    expect(progressSaid(0)).toBe("0 %");
    expect(progressSaid(1 / 2450)).toBe("0.04 %");
    expect(progressSaid(1 / 1000000)).toBe("< 0.01 %");
    expect(progressSaid(1)).toBe("100 %");
  });
});
