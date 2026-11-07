/** Same-view check for an already-open linked pair. No files/tabs/settings are opened, closed or replaced.
 * node desktop/scripts/flicker-run.mjs APP_PID p0 p1
 * CAVITAS_CLI=... OUT=... STEPS=120 override the executable, output folder and sweep length.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const [app, ...panes] = process.argv.slice(2);
if (!app || panes.length !== 2) throw new Error('usage: node desktop/scripts/flicker-run.mjs APP_PID PANE_A PANE_B');
const cli = process.env.CAVITAS_CLI ?? resolve(import.meta.dirname, '../../rust/target/release/cavitas');
const out = resolve(process.env.OUT ?? '.scratch/flicker-same-view');
mkdirSync(out, { recursive: true });
let flickers = 0;
for (const pane of panes) for (const gesture of ['rotate', 'pan']) {
  const params = JSON.stringify({ pane, gesture, frames: Number(process.env.STEPS ?? 120), exact: true, direction: gesture === 'pan' ? 'up' : undefined });
  const raw = execFileSync(cli, ['--app', app, 'call', 'app.measure', params], { encoding: 'utf8', maxBuffer: 16 * 2 ** 20 });
  const report = JSON.parse(raw);
  writeFileSync(resolve(out, `${pane}-${gesture}.json`), raw);
  if (!report.pixels || report.non_finite_views || report.pixels.steps.length !== report.frames)
    throw new Error(`incomplete pixel check for ${pane}/${gesture}`);
  flickers += report.pixels.flickers;
  const body = Math.max(...report.pixels.steps.flatMap(step => Object.values(step).map(p => p.body.changed)));
  const band = Math.max(...report.pixels.steps.flatMap(step => Object.values(step).map(p => p.band.changed)));
  console.log(`${pane} ${gesture}: ${report.pixels.flickers} flickers; worst body ${body}px, band ${band}px`);
}
console.log(`${flickers} flickers`);
if (flickers) process.exitCode = 1;
