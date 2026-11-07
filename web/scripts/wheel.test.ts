import { describe, expect, it } from "vitest";
import { plainScrollIsPage, wheelReader, type WheelBindings, type WheelInput } from "../src/viewer/wheel";

const DEFAULTS: WheelBindings = { plain: "auto", reading: "auto", ctrl: "zoom", alt: "fog" };

let clock = 0;
const wheelNotch = (held: Partial<WheelInput> = {}): WheelInput => ({
  altKey: false, ctrlKey: false, metaKey: false, deltaMode: 0, deltaX: 0, deltaY: 100, timeStamp: (clock += 1000), ...held,
});
const trackpad = (held: Partial<WheelInput> = {}): WheelInput => wheelNotch({ deltaX: 3, deltaY: 4.5, ...held });

/** What one event does, read fresh, on the given platform and in or out of a notebook frame. */
function action(event: WheelInput, bindings: Partial<WheelBindings>, mac: boolean, inFrame: boolean) {
  return wheelReader(mac, inFrame)(event, { ...DEFAULTS, ...bindings });
}

describe("auto is the page in a notebook frame and the scene on a page of its own", () => {
  it("resolves", () => {
    expect(plainScrollIsPage("auto", true)).toBe(true);
    expect(plainScrollIsPage("auto", false)).toBe(false);
    expect(plainScrollIsPage("page", false)).toBe(true);
    expect(plainScrollIsPage("scene", true)).toBe(false);
  });
});

for (const mac of [false, true]) {
  const bypass = mac ? { metaKey: true } : { ctrlKey: true };
  const platform = mac ? "a Mac" : "a PC";

  describe(`on ${platform}, in a notebook frame, by default`, () => {
    it("leaves a plain wheel and a plain trackpad scroll to the page", () => {
      expect(action(wheelNotch(), {}, mac, true)).toBe("page");
      expect(action(trackpad(), {}, mac, true)).toBe("page");
    });
    it("zooms with the bypass key and with a pinch", () => {
      expect(action(wheelNotch(bypass), {}, mac, true)).toBe("zoom");
      expect(action(trackpad({ ctrlKey: true }), {}, mac, true)).toBe("zoom");
    });
    it("fogs with Alt / Option", () => {
      expect(action(wheelNotch({ altKey: true }), {}, mac, true)).toBe("fog");
    });
  });

  describe(`on ${platform}, on a page of its own, by default`, () => {
    it("zooms from a wheel and pans from a trackpad, as before", () => {
      expect(action(wheelNotch(), {}, mac, false)).toBe("zoom");
      expect(action(trackpad(), {}, mac, false)).toBe("pan");
    });
  });

  describe(`on ${platform}, under each setting`, () => {
    it("takes the scroll for the scene when Scroll is Scene, read by Two fingers", () => {
      expect(action(wheelNotch(), { plain: "scene" }, mac, true)).toBe("zoom");
      expect(action(trackpad(), { plain: "scene" }, mac, true)).toBe("pan");
      expect(action(trackpad(), { plain: "scene", reading: "zoom" }, mac, true)).toBe("zoom");
      expect(action(wheelNotch(), { plain: "scene", reading: "pan" }, mac, true)).toBe("pan");
    });
    it("leaves it to the page when Scroll is Page, even on a page of its own", () => {
      expect(action(wheelNotch(), { plain: "page" }, mac, false)).toBe("page");
    });
    it("pans with the bypass key from a wheel when Ctrl scroll is Pan, and a pinch still zooms", () => {
      expect(action(wheelNotch(bypass), { ctrl: "pan" }, mac, true)).toBe("pan");
      expect(action(trackpad({ ctrlKey: true }), { ctrl: "pan" }, mac, true)).toBe("zoom");
    });
    it("passes Alt / Option on as a plain scroll when Alt scroll is Off", () => {
      expect(action(wheelNotch({ altKey: true }), { alt: "off" }, mac, true)).toBe("page");
      expect(action(wheelNotch({ altKey: true }), { alt: "off" }, mac, false)).toBe("zoom");
    });
  });
}

describe("the Mac binding moved: Command zooms, Option fogs, Control is a pinch", () => {
  it("on a Mac", () => {
    expect(action(wheelNotch({ metaKey: true }), {}, true, true)).toBe("zoom");
    expect(action(wheelNotch({ altKey: true }), {}, true, true)).toBe("fog");
    expect(action(wheelNotch({ ctrlKey: true }), { ctrl: "pan" }, true, true)).toBe("zoom");
  });
  it("on a PC, Ctrl over a wheel follows the setting", () => {
    expect(action(wheelNotch({ ctrlKey: true }), { ctrl: "pan" }, false, true)).toBe("pan");
  });
});

describe("one burst means one thing", () => {
  it("holds a burst's reading until a gap, and a sideways delta proves a trackpad", () => {
    const read = wheelReader(false, false);
    const bindings = { ...DEFAULTS };
    const at = 10_000;
    expect(read(wheelNotch({ deltaY: 120, timeStamp: at }), bindings)).toBe("zoom");
    expect(read(wheelNotch({ deltaY: 60, timeStamp: at + 20 }), bindings)).toBe("zoom");
    expect(read(wheelNotch({ deltaX: 5, deltaY: 0, timeStamp: at + 40 }), bindings)).toBe("pan");
    expect(read(wheelNotch({ deltaY: 120, timeStamp: at + 60 }), bindings)).toBe("pan");
    expect(read(wheelNotch({ deltaY: 120, timeStamp: at + 1000 }), bindings)).toBe("zoom");
  });
});

describe("focus owns an Auto scroll", () => {
  for (const mac of [false, true]) {
    it(`pans straight and sideways scrolls in a focused scene (${mac ? "Mac" : "PC"})`, () => {
      const read = wheelReader(mac, true);
      expect(read(wheelNotch(), DEFAULTS, true)).toBe("pan");
      expect(read(trackpad(), DEFAULTS, true)).toBe("pan");
      expect(read(trackpad(), DEFAULTS, false)).toBe("page");
      expect(read(trackpad(), { ...DEFAULTS, plain: "page" }, true)).toBe("page");
      expect(read(trackpad({ ctrlKey: true }), DEFAULTS, true)).toBe("zoom");
      expect(read(trackpad({ altKey: true }), DEFAULTS, true)).toBe("fog");
    });
  }
});
