/** Read-only analysis of four independent A/B/B/A runs. This never changes the renderer default. */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function compareKernels(runs) {
  assert.equal(runs.length, 4, "provide A1, B1, B2, A2");
  assert.deepEqual(runs.map(run => run.arm), ["reference", "specialized", "specialized", "reference"]);
  assert(runs.every(run => run.complete && run.errors.length === 0), "incomplete or failed run");
  assert.equal(new Set(runs.map(run => run.started)).size, 4, "four independent runs are required");
  for (let index = 1; index < 4; index += 1) {
    assert(Date.parse(runs[index].started) > Date.parse(runs[index - 1].finished), "runs must be sequential in A/B/B/A order");
  }
  for (const field of ["commit", "projection", "viewport", "frames", "platform", "adapter", "scene", "timingScope", "profile", "wordStats", "wordWriter", "tileBatch"]) {
    assert(runs.every(run => JSON.stringify(run[field]) === JSON.stringify(runs[0][field])), `mismatched ${field}`);
  }
  assert(runs[0].scene?.sites > 0, "missing scene identity");
  const names = ["whole", "turn", "channel", "close", "cut"];
  for (const run of runs) assert.deepEqual(run.paths.map(path => path.path), names, "missing camera path");
  const classification = (old, candidate) => Math.max(...candidate) < Math.min(...old) ? "separated gain"
    : Math.min(...candidate) > Math.max(...old) ? "separated slowdown" : "overlapping runs";
  const paths = names.map((path, index) => {
    const rows = runs.map(run => run.paths[index]);
    const count = rows[0].count;
    assert.equal(count, runs[0].frames * (path === "turn" ? 2 : 1), `unexpected ${path} frame count`);
    assert(rows.every(row => row.count === count && row.samples.length === count &&
      row.samples.every(value => Number.isFinite(value) && value >= 0)), `invalid ${path} samples`);
    const totals = rows.map(row => row.gpuMs.p95);
    assert(totals.every(value => Number.isFinite(value) && value >= 0));
    const reference = [totals[0], totals[3]], candidate = [totals[1], totals[2]];
    const stages = [...new Set(rows.flatMap(row => Object.keys(row.passes)))];
    return { path, referenceP95: reference, candidateP95: candidate, comparison: classification(reference, candidate),
      candidateWithin33ms: candidate.every(value => value <= 33),
      picturesMatch: rows.every(row => row.fingerprint === rows[0].fingerprint),
      passes: Object.fromEntries(stages.map(stage => {
        const values = rows.map(row => row.passes[stage]?.p95);
        return [stage, values.every(Number.isFinite) ? { referenceP95: [values[0], values[3]],
          candidateP95: [values[1], values[2]], comparison: classification([values[0], values[3]], [values[1], values[2]]) }
          : { comparison: "stage missing from an arm" }];
      })) };
  });
  return { commit: runs[0].commit, projection: runs[0].projection, scene: runs[0].scene, adapter: runs[0].adapter,
    profile: runs[0].profile ?? false, wordStats: runs[0].wordStats ?? false,
    wordWriter: runs[0].wordWriter ?? "auto",
    tileBatch: runs[0].tileBatch ?? "1",
    viewport: runs[0].viewport, frames: runs[0].frames, timingScope: runs[0].timingScope ?? "legacy-points-pass-through-drawn", timing: runs[0].adapter.timestampQuery ? "GPU timestamp" : "completion clock",
    firstDrawMs: runs.map(run => run.firstDrawMs), paths,
    picturesMatch: paths.every(path => path.picturesMatch), allCandidatePathsWithin33ms: paths.every(path => path.candidateWithin33ms),
    note: "One scene and camera only. Separated run ranges are not confidence intervals. Review all scenes/cameras and correctness before changing the default." };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const [a1, b1, b2, a2, output] = process.argv.slice(2);
  assert(a2, "Usage: node scripts/points-kernel.compare.mjs A1.json B1.json B2.json A2.json [SUMMARY.json]");
  const files = [a1, b1, b2, a2].map(file => realpathSync(file));
  assert.equal(new Set(files).size, 4, "do not pass the same file as two repetitions");
  const summary = compareKernels(files.map(file => JSON.parse(readFileSync(file, "utf8"))));
  console.log(`${summary.scene.sites} sites, ${summary.projection}, ${summary.timing}`);
  console.table(summary.paths.map(path => ({ path: path.path, referenceP95: path.referenceP95.join(" / "),
    candidateP95: path.candidateP95.join(" / "), comparison: path.comparison, picturesMatch: path.picturesMatch,
    within33ms: path.candidateWithin33ms })));
  console.log(summary.note);
  if (output) writeFileSync(output, JSON.stringify(summary, null, 2) + "\n");
}
