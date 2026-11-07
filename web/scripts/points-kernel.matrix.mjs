/** Review the complete three-scene/two-camera experiment; never changes a renderer default. */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function kernelMatrix(reports) {
  const scenes = ["S4", "dense10m", "disordered10m"], cameras = ["orthographic", "perspective"];
  assert.equal(reports.length, 6, "six independent scene/camera summaries required");
  for (const scene of scenes) for (const projection of cameras) {
    assert.equal(reports.filter(report => report.label === scene && report.projection === projection).length, 1,
      `missing or duplicate ${scene}/${projection}`);
  }
  for (const field of ["commit", "adapter", "viewport", "frames", "timing", "timingScope", "profile", "wordStats", "wordWriter", "tileBatch"]) {
    assert(reports.every(report => JSON.stringify(report[field]) === JSON.stringify(reports[0][field])), `mismatched ${field}`);
  }
  const rows = [];
  // Counts belong to the three existing benchmark inputs, including the 9.94 M disordered fixture.
  const fixtureSites = { S4: 10122944, dense10m: 10077696, disordered10m: 9938611 };
  const fullWorkload = reports.every(report => report.scene?.sites === fixtureSites[report.label] && report.frames >= 60 &&
    report.viewport?.width === 1000 && report.viewport?.height === 620 && report.viewport?.ratio === 2);
  for (const report of reports) {
    assert.deepEqual(report.paths.map(row => row.path), ["whole", "turn", "channel", "close", "cut"]);
    for (const row of report.paths) {
      assert.equal(row.referenceP95.length, 2); assert.equal(row.candidateP95.length, 2);
      assert([...row.referenceP95, ...row.candidateP95].every(value => Number.isFinite(value) && value >= 0));
      // Derive the classification from the numbers; never trust an editable summary's label.
      const gain = Math.max(...row.candidateP95) < Math.min(...row.referenceP95);
      const slowdown = Math.min(...row.candidateP95) > Math.max(...row.referenceP95);
      rows.push({ scene: report.label, projection: report.projection, path: row.path,
        referenceP95: row.referenceP95, candidateP95: row.candidateP95, gain, slowdown,
        picturesMatch: row.picturesMatch === true, within33ms: row.candidateP95.every(value => value <= 33) });
    }
  }
  const targetMeasured = !reports.some(report => report.profile || report.wordStats) && reports[0].adapter?.vendor === "intel" && reports[0].adapter?.architecture === "gen-12lp" &&
    reports[0].adapter?.timestampQuery === true && reports[0].timing === "GPU timestamp" && reports[0].timingScope === "points-clear-through-drawn" && fullWorkload;
  return { commit: reports[0].commit, targetMeasured, rows,
    allPathsFaster: targetMeasured && rows.every(row => row.gain && row.picturesMatch),
    allPathsWithin33ms: targetMeasured && rows.every(row => row.within33ms && row.picturesMatch),
    note: "Timing evidence only. Correctness, packed playback, startup and regression checks are also required. No default is changed." };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const [s4o, s4p, denseo, densep, disorderedo, disorderedp, output] = process.argv.slice(2);
  assert(disorderedp, "Usage: node scripts/points-kernel.matrix.mjs S4-ortho.json S4-perspective.json dense-ortho.json dense-perspective.json disordered-ortho.json disordered-perspective.json [OUT.json]");
  const labels = ["S4", "S4", "dense10m", "dense10m", "disordered10m", "disordered10m"];
  const matrix = kernelMatrix([s4o, s4p, denseo, densep, disorderedo, disorderedp].map((file, index) =>
    ({ ...JSON.parse(readFileSync(file, "utf8")), label: labels[index] })));
  console.table(matrix.rows);
  console.log(JSON.stringify({ targetMeasured: matrix.targetMeasured, allPathsFaster: matrix.allPathsFaster,
    allPathsWithin33ms: matrix.allPathsWithin33ms, note: matrix.note }));
  if (output) writeFileSync(output, JSON.stringify(matrix, null, 2) + "\n");
}
