import { describe, expect, it } from "vitest";
import { namedInPython } from "../src/state/defaults";
import type { SceneDocument } from "../src/types";

describe("settings named in Python", () => {
  it("take each field's own defaults where Python's spelling leaves them out", () => {
    const document = { style: { window: { origin: [-0.5, 0, 0], offset: [0, 0, 0], tolerance: 1 } } } as unknown as SceneDocument;
    expect(namedInPython(document).window).toEqual({ origin: [-0.5, 0, 0], offset: [0, 0, 0], tolerance: 1, guests: [] });
  });

  it("leave out a value the schema refuses", () => {
    const document = { style: { volumeMode: "projection" } } as unknown as SceneDocument;
    expect(namedInPython(document).volumeMode).toBeUndefined();
  });
});
