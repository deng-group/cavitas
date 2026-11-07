import { expect, it } from "vitest";
import { compareKernels } from "./points-kernel.compare.mjs";

function runs(values = [12, 7, 8, 13]) {
  return values.map((value, index) => ({ arm: ["reference", "specialized", "specialized", "reference"][index],
    complete: true, errors: [], started: `2026-10-25T00:00:0${index * 2}Z`, finished: `2026-10-25T00:00:0${index * 2 + 1}Z`,
    timingScope: "points-clear-through-drawn", commit: "test-revision", projection: "orthographic", viewport: [1000, 620, 2], frames: 2, platform: "test",
    adapter: { vendor: "test", timestampQuery: true }, scene: { sites: 512 }, firstDrawMs: 5,
    paths: ["whole", "turn", "channel", "close", "cut"].map(path => ({ path, count: path === "turn" ? 4 : 2, samples: Array(path === "turn" ? 4 : 2).fill(value),
      gpuMs: { p95: value }, fingerprint: 123, passes: { points: { p95: value } } })) }));
}

it("distinguishes separated repeated results from overlapping runs without changing a default", () => {
  expect(compareKernels(runs()).paths[0].comparison).toBe("separated gain");
  expect(compareKernels(runs([7, 12, 13, 8])).paths[0].comparison).toBe("separated slowdown");
  expect(compareKernels(runs([7, 8, 6, 9])).paths[0].comparison).toBe("overlapping runs");
});

it("refuses incompatible, duplicated, incomplete or overlapping measurements", () => {
  for (const mutate of [
    (data) => { data[1].commit = "other"; },
    (data) => { data[1].scene.sites = 513; },
    (data) => { data[1].timingScope = "legacy-points-pass-through-drawn"; },
    (data) => { data[1].profile = true; },
    (data) => { data[1].wordStats = true; },
    (data) => { data[1].wordWriter = "local"; },
    (data) => { data[1].tileBatch = "8"; },
    (data) => { data[1].started = data[0].started; },
    (data) => { data[1].complete = false; },
    (data) => { data[1].started = data[0].finished; },
    (data) => { data[1].paths.pop(); },
    (data) => { data[1].paths[0].samples.pop(); },
  ]) {
    const data = runs(); mutate(data);
    expect(() => compareKernels(data)).toThrow();
  }
});

it("keeps picture failures and clock type visible independently of a timing gain", () => {
  const data = runs();
  data[1].paths[0].fingerprint = 124;
  for (const run of data) run.adapter.timestampQuery = false;
  const summary = compareKernels(data);
  expect(summary.picturesMatch).toBe(false);
  expect(summary.timing).toBe("completion clock");
  expect(summary.paths[0].comparison).toBe("separated gain");
});

// A gain in one camera must not hide a slowdown elsewhere in the complete experiment.
import { kernelMatrix } from "./points-kernel.matrix.mjs";
function reports() {
  return ["S4", "dense10m", "disordered10m"].flatMap(label => ["orthographic", "perspective"].map(projection => ({
    ...compareKernels(runs()), label, projection, scene: { sites: { S4: 10122944, dense10m: 10077696, disordered10m: 9938611 }[label] }, frames: 60,
    viewport: { width: 1000, height: 620, ratio: 2 }, adapter: { vendor: "intel", architecture: "gen-12lp", timestampQuery: true },
  })));
}
it("requires every path on the physical target and keeps the 33 ms goal separate", () => {
  expect(kernelMatrix(reports()).allPathsFaster).toBe(true);
  const data = reports(); data[4].paths[2].candidateP95 = [20, 21];
  expect(kernelMatrix(data).allPathsFaster).toBe(false);
  expect(kernelMatrix(data).rows.filter(row => row.slowdown)).toHaveLength(1);
  for (const report of data) for (const path of report.paths) { path.referenceP95 = [50, 51]; path.candidateP95 = [40, 41]; }
  expect(kernelMatrix(data).allPathsFaster).toBe(true);
  expect(kernelMatrix(data).allPathsWithin33ms).toBe(false);
});
it("rejects incomplete or mismatched matrices and refuses an RTX result as target acceptance", () => {
  expect(() => kernelMatrix(reports().slice(1))).toThrow();
  const data = reports(); data[2].commit = "other";
  expect(() => kernelMatrix(data)).toThrow();
  const rtx = reports(); for (const report of rtx) report.adapter.vendor = "nvidia";
  expect(kernelMatrix(rtx).allPathsFaster).toBe(false);
  const pictures = reports(); pictures[0].paths[0].picturesMatch = false;
  expect(kernelMatrix(pictures).allPathsFaster).toBe(false);
  const tiny = reports(); for (const report of tiny) report.scene.sites = 512;
  expect(kernelMatrix(tiny).targetMeasured).toBe(false);
  const empty = reports(); empty[0].paths[0].candidateP95 = [];
  expect(() => kernelMatrix(empty)).toThrow();
  for (const flag of ["profile", "wordStats"]) {
    const instrumented = reports(); for (const report of instrumented) report[flag] = true;
    expect(kernelMatrix(instrumented).targetMeasured).toBe(false);
  }
});
