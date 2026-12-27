/** What a report to the project's public issues holds (`desktop/src/issue-text.ts`): never a path, a user's name or a line of a file. */
import { describe, expect, it } from "vitest";
import { issueOfAgent, issueOfError, withoutPrivate, type Machine } from "../../desktop/src/issue-text";

const mac: Machine = { version: "0.4.2", system: "macOS 26.1", home: "/Users/jane doe", user: "jane" };
const windows: Machine = { version: "0.4.2", system: "Windows", home: "C:\\Users\\Jane", user: "Jane" };

describe("a report", () => {
  it("names a file by its kind, and no folder or person", () => {
    const issue = issueOfError("cannot open /Users/jane doe/My runs/secret, phase.v2.cavitas.json: its name names no format; open CIF", mac, ["/Users/jane doe/My runs/secret, phase.v2.cavitas.json"]);
    expect(issue).toEqual({ title: "cannot open [file].json: its name names no format",
      text: "cannot open [file].json: its name names no format; open CIF\n\ncavitas 0.4.2 (app), macOS 26.1" });
  });
  it.each([
    ["cannot open /Users/jane doe/run 3.cif: damaged", mac, "cannot open [file].cif: damaged"],
    ["cannot open /private/tmp/jane/a.xyz: no atoms", mac, "cannot open [file].xyz: no atoms"],
    ["cannot open C:\\Users\\Jane\\My Runs\\a.xyz: no atoms", windows, "cannot open [file].xyz: no atoms"],
    ["cannot open \\\\?\\C:\\Users\\Jane\\a.xyz: no atoms", windows, "cannot open [file].xyz: no atoms"],
    ["jane@192.0.2.10: Permission denied (jane)", mac, "[account]: Permission denied ([user])"],
    ["none of CIF, POSCAR/XDATCAR, XYZ", mac, "none of CIF, POSCAR/XDATCAR, XYZ"],
  ])("%s", (said, machine, expected) => expect(withoutPrivate(said, machine)).toBe(expected));
  it("knows an open file by its name alone", () => {
    expect(withoutPrivate("phase-x.xtc: its stored frames were not reused", mac, ["/data/phase-x.xtc"])).toBe("[file].xtc: its stored frames were not reused");
  });
  it("holds nothing an error quotes from a file", () => {
    const { title, text } = issueOfError("cannot open /a/b.xyz: an atom line has no column 5: \"Zn 0.25 \\\"x\\\" 0.5\"; type 3 has mass 12.75, as `3 12.75 # Fe`", mac);
    for (const kept of [title, text.split("\n")[0]]) expect(kept).not.toMatch(/Zn|0\.25|12\.75|Fe/);
    expect(text).toContain("no column 5: \"…\"");
  });
  it("keeps an agent's own words, less what is private", () => {
    expect(issueOfAgent({ title: "A pane turns grey", text: "`cavitas set` on /Users/jane doe/x.cif at 0.25" }, mac)).toEqual({ title: "A pane turns grey",
      text: "`cavitas set` on [file]\n\ncavitas 0.4.2 (app), macOS 26.1" });
  });
});
