import { describe, expect, it } from "vitest";
import { SettingsSchema } from "../src/settings/schema";
import { SETTINGS_REGISTRY, matchingSettings } from "../src/settings/registry";

describe("searchable settings", () => {
  it("covers every schema key without adding a second default registry", () => {
    expect(Object.keys(SETTINGS_REGISTRY).sort()).toEqual(Object.keys(SettingsSchema.shape).sort());
    for (const entry of Object.values(SETTINGS_REGISTRY)) {
      expect(entry.label.length).toBeGreaterThan(0);
      expect(entry.help.length).toBeGreaterThan(0);
      expect(entry.ariaLabel.length).toBeGreaterThan(0);
    }
  });
  it("finds independently editable settings across apps", () => {
    expect(matchingSettings("fog").map((entry) => entry.key)).toContain("fog");
    expect(matchingSettings("interaction scroll").map((entry) => entry.key)).toContain("plainScroll");
    expect(matchingSettings("structure sphere").map((entry) => entry.key)).toContain("guestAtomScale");
    expect(matchingSettings("no-such-setting")).toEqual([]);
  });
});
