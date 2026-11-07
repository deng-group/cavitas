import { describe, expect, it } from "vitest";
import { appLink, BROWSER_MARK } from "../src/link/app-handoff";

const at = (href: string) => {
  const url = new URL(href);
  return { href: url.href, protocol: url.protocol, hostname: url.hostname, search: url.search };
};

describe("a notebook's link, handed to the app", () => {
  it("offers a page a session served on loopback to the app, by the cavitas-view scheme", () => {
    expect(appLink(at("http://127.0.0.1:8766/cavitas-0a1b2c3d4e/"), { base: "/cavitas-0a1b2c3d4e/" }))
      .toBe("cavitas-view://open?url=http%3A%2F%2F127.0.0.1%3A8766%2Fcavitas-0a1b2c3d4e%2F");
    expect(appLink(at("http://localhost:8767/cavitas-0a1b2c3d4e/#x"), { base: "/cavitas-0a1b2c3d4e/" }))
      .toBe("cavitas-view://open?url=http%3A%2F%2Flocalhost%3A8767%2Fcavitas-0a1b2c3d4e%2F");
  });

  it("draws here a page asked to stay, opened without a server, or not on loopback", () => {
    expect(appLink(at(`http://127.0.0.1:8766/cavitas-0a1b2c3d4e/?${BROWSER_MARK}=1`), { base: "/cavitas-0a1b2c3d4e/" })).toBeNull();
    expect(appLink(at("http://127.0.0.1:8766/cavitas-0a1b2c3d4e/"), {})).toBeNull();
    expect(appLink(at("http://127.0.0.1:8766/cavitas-0a1b2c3d4e/"), undefined)).toBeNull();
    expect(appLink(at("http://example.org/cavitas-0a1b2c3d4e/"), { base: "/cavitas-0a1b2c3d4e/" })).toBeNull();
    expect(appLink(at("file:///tmp/view.html"), { base: "/x/" })).toBeNull();
    // The prefix is the key: a bare ten-digit name, or another path, is not a cavitas session's page.
    expect(appLink(at("http://127.0.0.1:8766/0a1b2c3d4e/"), { base: "/0a1b2c3d4e/" })).toBeNull();
    expect(appLink(at("http://127.0.0.1:8766/cavitas-0a1b2c3d4e/export"), { base: "/cavitas-0a1b2c3d4e/" })).toBeNull();
  });
});
