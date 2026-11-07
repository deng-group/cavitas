import { expect, it } from "vitest";
import { measureFrames } from "../src/lib/measure-frames";
import { addPhase, timed } from "../src/lib/present-profile";
import { probe, recordWork } from "../src/lib/probe";

it("attributes forced frames and restores the old probe and upload methods", () => {
  const original = () => undefined;
  const gl = { texImage2D: original, texSubImage2D: original, bufferData: original, bufferSubData: original };
  const before = probe;
  const measured = measureFrames(gl as unknown as WebGL2RenderingContext);
  measured.before();
  addPhase("bricks", 3); addPhase("bricks", 2); recordWork("frustumBricks", 42);
  (gl.texSubImage2D as (...args: unknown[])=>unknown)(new Float32Array(8));
  measured.after();
  measured.before(); timed("holds", () => 1); measured.after();
  const report = measured.report();
  expect(report.phases_ms.bricks.max).toBe(5);
  expect(report.work.frustumBricks.mean).toBe(21);
  expect(report.work.uploadCalls.max).toBe(1);
  expect(report.work.suppliedBytes.max).toBe(32);
  measured.stop();
  expect(probe).toBe(before); expect(gl.texSubImage2D).toBe(original);
});
