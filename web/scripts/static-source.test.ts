import { expect, it } from "vitest";
import { gzipSync } from "node:zlib";
import { resourceFor, resourcePath } from "../src/library/source";
import { inlineStore, pickedStore } from "../src/static/store";

it("every auxiliary stream path survives the resource contract", () => {
  for (const path of ["shifts/2/0", "gaps/0/0", "boxes/0/0", "chunk/2/1", "frame/128/0", "whole/128/0", "scene/0/0"])
    expect(resourcePath(resourceFor(path))).toBe(path);
});
it("inline bytes decode the same gzip resource and honor cancellation", async () => {
  const store = inlineStore({ "chunk/2/0": gzipSync("kernel bytes").toString("base64") });
  const source = store.source("");
  expect(new TextDecoder().decode(await source.read({ kind: "chunk", id: "2/0" }, new AbortController().signal))).toBe("kernel bytes");
  const abort = new AbortController(); abort.abort();
  await expect(source.read({ kind: "chunk", id: "2/0" }, abort.signal)).rejects.toThrow();
});
it("directory files retain nested pane paths", async () => {
  const file = new File(["kernel bytes"], "0");
  Object.defineProperty(file, "webkitRelativePath", { value: "export/panes/1/scene/0/0" });
  const store = pickedStore([file]);
  expect(new TextDecoder().decode(await store.source("panes/1/").read({ kind: "scene-page", id: "0/0" }, new AbortController().signal))).toBe("kernel bytes");
  await expect(store.read("manifest.json", new AbortController().signal)).rejects.toThrow("choose the export folder");
});
