import { describe, expect, it } from "vitest";
import { SettingsSchema } from "../src/settings/schema";
import type { SceneDocument } from "../src/types";
import { resolveSettings } from "../src/state/defaults";
import { settingsSnippet } from "../src/lib/snippet";
import { PANEL_CONTROLS, pythonKeyword } from "../src/state/python-parameters";
import { pythonKeywords } from "../src/state/python-surface";

const defaults = SettingsSchema.parse({});
const scene = (style: SceneDocument["style"]) => ({ style, repeat: defaults.repeat, cavities: [], guests: [] }) as unknown as SceneDocument;

describe("Python keywords for the panel's controls", () => {
  it("lets a keyword named in the call outrank what the device remembers", () => {
    const remembered = { enabled: true, shared: { settings: { findCavitiesOnOpen: true, fog: 3 } }, snapshot: null };
    const opened = resolveSettings(scene({ findCavitiesOnOpen: false }), remembered as never);
    expect(opened.findCavitiesOnOpen).toBe(false);
    expect(opened.fog).toBe(3);
  });
  it("names every keyword once, setting keywords from the registry", () => {
    const names: string[] = [];
    for (const keyword of pythonKeywords()) names.push(keyword.python);
    expect(new Set(names).size).toBe(names.length);
    expect(pythonKeyword("background")).toBe("background_color");
    expect(pythonKeyword("cavityTopK")).toBe("cavity_top_k");
  });
  it("writes the scene state the panel holds as the keywords that set it", () => {
    const call = settingsSnippet({ ...defaults, fog: 2 }, defaults, {
      cavityOverrides: { A1: { color: "#ff3b30" }, B2: {} },
      poses: { A1: { angles: [0, 45, 0], shift: [0, 0, 0] } },
      tolerance: 0.001,
    });
    expect(call).toContain("fog=2,");
    expect(call).toContain('cavity_overrides={"A1": {"color": "#ff3b30"}},');
    expect(call).toContain('poses={"A1": {"angles": (0, 45, 0), "shift": (0, 0, 0)}},');
    expect(call).toContain("cavity_tolerance=0.001,");
    expect(call).not.toContain("by_label");
  });
  it("gives every control but a panel one a keyword", () => {
    for (const [name, control] of Object.entries(PANEL_CONTROLS)) {
      expect(control.python.length > 0, name).toBe(control.kind !== "panel");
    }
  });
});
