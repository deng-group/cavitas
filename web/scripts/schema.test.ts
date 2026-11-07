/**
 * The registry, and the two things it is here to stop.
 *
 * Three defects in one day came from a settings key written in one place and
 * not another. Two of them were test fixtures: a key nobody mentioned arrived
 * as `undefined`, arithmetic on it gave NaN, NaN failed both sides of a bounds
 * check, and a filter nobody had asked to filter anything returned nothing at
 * all. What is checked here is that neither can happen again through this door.
 */
import { expect, test } from "vitest";
import { z } from "zod";
import {
  isLive,
  isRemembered,
  SETTING_KEYS,
  SETTING_PLACES,
  SETTING_SCOPES,
  SettingsSchema,
  STAYS_WITH_ITS_WINDOW,
  travels,
  TRAVELLING_KEYS,
} from "../src/settings/schema";
import { settingsJsonSchema } from "../src/settings/json";
import { pythonName } from "../src/settings/registry";
import { check } from "./harness";

check("the registry is not empty, which is the way a schema fails quietly", SETTING_KEYS.length > 40, `${SETTING_KEYS.length} settings`);

test("a fixture that mentions nothing still gets every setting", () => {
  const settings = SettingsSchema.parse({}) as Record<string, unknown>;
  const missing = SETTING_KEYS.filter((key) => settings[key] === undefined);
  expect(missing, `arrive as undefined: ${missing.join(", ")}`).toEqual([]);
});

test("a fixture that mentions some gets the rest, and keeps what it said", () => {
  const settings = SettingsSchema.parse({ cavityProbeRadius: 1.65 });
  // The one it named, and one it did not.
  expect(settings.cavityProbeRadius).toBe(1.65);
  expect(settings.cavityTopK).toBe(0);
});

test("a scene change preserves continuity by default", () => {
  const settings = SettingsSchema.parse({});
  expect(settings.transition).toBe("morph");
  expect(settings.transitionDuration).toBe(600);
});

test("a misspelled key is refused rather than ignored", () => {
  // `strictObject`, so this is an error and not a setting that does nothing.
  expect(() => SettingsSchema.parse({ cavityTopk: 3 })).toThrow();
});

test("a value of the wrong kind is refused", () => {
  expect(() => SettingsSchema.parse({ cavityTopK: "three" })).toThrow();
  expect(() => SettingsSchema.parse({ rendering: "glossy" })).toThrow();
});

test("the nested repeat is one setting, and it is filled in too", () => {
  const { repeat } = SettingsSchema.parse({});
  expect(repeat).toEqual({
    a: { count: 1, mode: "both" },
    b: { count: 1, mode: "both" },
    c: { count: 1, mode: "both" },
  });
});

test("every setting can be written out as JSON schema, which is what Python reads", () => {
  const json = z.toJSONSchema(SettingsSchema, { io: "input" }) as {
    properties: Record<string, { default?: unknown }>;
  };
  expect(Object.keys(json.properties).sort()).toEqual([...SETTING_KEYS].sort());
  const undefaulted = Object.entries(json.properties)
    .filter(([, field]) => field.default === undefined)
    .map(([key]) => key);
  expect(undefaulted, `carry no default into Python: ${undefaulted.join(", ")}`).toEqual([]);
});

test("every setting declares a scope, because a silent default is how `repeat` got in", () => {
  const unscoped = SETTING_KEYS.filter(
    (key) => !["figure", "opening", "live"].includes(SETTING_SCOPES[key]),
  );
  expect(unscoped, `declare no scope: ${unscoped.join(", ")}`).toEqual([]);
});

test("the scope reaches the JSON schema, which is the copy Python reads", () => {
  const json = z.toJSONSchema(SettingsSchema, { io: "input" }) as {
    properties: Record<string, { scope?: string }>;
  };
  const scopes = Object.fromEntries(
    Object.entries(json.properties).map(([key, field]) => [key, field.scope]),
  );
  expect(scopes).toEqual(SETTING_SCOPES);
});

test("a figure key is neither remembered nor live, and a live one is both", () => {
  // The two questions the rest of the code asks, answered from one declaration.
  expect(isRemembered("repeat")).toBe(false);
  expect(isLive("repeat")).toBe(false);
  expect(isRemembered("panelWidth")).toBe(true);
  expect(isLive("panelWidth")).toBe(false);
  expect(isRemembered("atomScale")).toBe(true);
  expect(isLive("atomScale")).toBe(true);
  // A key this build has never heard of is neither, so an older record's
  // retired key cannot travel on the strength of not being recognised.
  expect(isRemembered("showCrossBonds")).toBe(false);
  expect(isLive("showCrossBonds")).toBe(false);
});

test("every setting declares where it lives across the link, beside its scope", () => {
  const unplaced = SETTING_KEYS.filter((key) => !["scene", "workspace", "machine"].includes(SETTING_PLACES[key]));
  expect(unplaced, `declare no place: ${unplaced.join(", ")}`).toEqual([]);
});

test("the place reaches the JSON schema, with the scope and the Python keyword", () => {
  const json = settingsJsonSchema() as { properties: Record<string, { place?: string; scope?: string; python?: string }> };
  const places = Object.fromEntries(Object.entries(json.properties).map(([key, field]) => [key, field.place]));
  expect(places).toEqual(SETTING_PLACES);
  for (const key of SETTING_KEYS) expect(json.properties[key].python).toBe(pythonName(key));
  expect(json.properties.imageMargin.python).toBe("margin");
});

test("a scene or Workspace key travels and a machine key stays", () => {
  expect(travels("atomScale")).toBe(true);
  expect(travels("repeat")).toBe(true);
  expect(travels("syncSettings")).toBe(true);
  expect(travels("panelWidth")).toBe(false);
  expect(travels("ctrlScroll")).toBe(false);
  expect(travels("findCavitiesOnOpen")).toBe(false);
  // Unknown to this build: not answered here; the ledger passes it on as it came.
  expect(travels("showCrossBonds")).toBe(false);
  expect(TRAVELLING_KEYS).toEqual(SETTING_KEYS.filter((key) => SETTING_PLACES[key] !== "machine"));
});

test("what a window keeps to itself among viewers is never sent to another machine either", () => {
  const sent = [...STAYS_WITH_ITS_WINDOW].filter((key) => travels(key));
  expect(sent).toEqual([]);
});
