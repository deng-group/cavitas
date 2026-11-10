import type { WorkspaceHandle } from "@cavitas/studio";
import type { Viewer } from "../../web/src/viewer/gl/viewer";
import { sharedCanvas } from "./diagnostics";
import { refitPageCanvases } from "../../web/src/viewer/gl/shared";
import { compareViews } from "./measure-pixels";
import { measureFrames } from "../../web/src/lib/measure-frames";
const refused = (error: string, fix: string) => ({ ok: false, error, fix });

/**
 * A person's drag, timed: pointer events sent to the pane's own canvas host through the handlers a mouse reaches
 * (the left button turns, the right pans), each move followed by the frame it asks for. A window behind other apps
 * gets no animation frames, so each frame is drawn outright and waited on with a 1px read, as `measure` does.
 * `press` is the pointer going down (a turn finds its pivot there); `move` is the handler's own work for one event,
 * the camera and every linked pane included; `draw` and `read` are the frame.
 */
export async function measureDrag(workspace: WorkspaceHandle, pane: string | null, gesture: "rotate" | "pan", frames: number, density?: number, exact = false, upward = false): Promise<unknown> {
  if (!pane || !workspace.state().tabs.some((tab) => tab.pane === pane)) return refused("no structure is open in the app", "cavitas open PATH");
  const steps = Math.min(Math.max(Math.round(frames) || 240, 10), 2400);
  const automation = workspace.pane(pane).automation() as { renderer(): unknown; ready(): Promise<void> } | undefined;
  await automation?.ready();
  const viewer = automation?.renderer() as { draw(exact?: boolean): void } | null | undefined;
  const gl = sharedCanvas()?.getContext("webgl2");
  const box = workspace.rect(pane);
  if (!viewer || !gl || !box) return refused(`pane ${pane} has no scene drawn yet`, "cavitas viewing");
  const before = await workspace.command(pane, "view.state", {});
  if ("error" in before) return before;
  const camera = (before.result as { camera: unknown }).camera;
  const x0 = box.left + box.width / 2;
  const y0 = box.top + box.height / 2;
  const page = sharedCanvas();
  const root = (page?.getRootNode() as Document | ShadowRoot | undefined) ?? document;
  const target = root.elementFromPoint(x0, y0);
  if (!target) return refused(`nothing stands at the middle of pane ${pane}`, "cavitas viewing");
  const own = Object.getOwnPropertyDescriptor(window, "devicePixelRatio");
  if (density) {
    Object.defineProperty(window, "devicePixelRatio", { value: density, configurable: true });
    refitPageCanvases();
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const button = gesture === "rotate" ? 0 : 2;
  const fire = (type: string, x: number, y: number) => target.dispatchEvent(new PointerEvent(type, {
    pointerId: 71, pointerType: "mouse", isPrimary: true, button: type === "pointermove" ? -1 : button, buttons: type === "pointerup" ? 0 : 1 << (button === 2 ? 1 : 0),
    clientX: x, clientY: y, bubbles: true, cancelable: true, composed: true,
  }));
  // A turn sweeps half the pane's width (half a revolution); a pan carries the scene a third of the width.
  const up = upward && gesture === "pan";
  const reach = gesture === "rotate" ? box.width * 0.5 : up ? box.height / 2 : box.width / 3;
  const probe = new Uint8Array(4);
  const samples: { step: number; move: number; draw: number; read: number }[] = [];
  // Every other pane on screen, which a linked turn moves too: each step's view is kept, so a follower that steps
  // back and forth (a flicker) shows as reversals and as steps far from the dragged pane's own.
  type Viewing = Pick<Viewer, "getView" | "draw" | "three">;
  const viewOf = (one: string) => (workspace.pane(one).automation() as { renderer(): unknown } | undefined)?.renderer() as Viewing | null | undefined;
  const followers = workspace.state().groups.map((group) => group.active).filter((one): one is string => !!one && one !== pane && !!workspace.rect(one));
  const lead = viewer as unknown as Viewing;
  const tracks = new Map<string, number[][]>([[pane, []], ...followers.map((one) => [one, []] as [string, number[][]])]);
  // Each pane's camera as drawn: a field of view or a stand-off that jumps from step to step is a picture that pops.
  type Lens = { projection: string; fov: number | null; z: number; scale_y: number };
  const lenses = new Map<string, Lens[]>([...tracks.keys()].map((one) => [one, []]));
  const comparisons: ReturnType<typeof compareViews>[] = [];
  let broken = 0;
  // What each pane shows, read back from the page's canvas after every step: the share of its pixels that are not
  // its background. A crystal can change this abruptly at a zone axis; only the same-view pixel comparison certifies a defect.
  const pixels = page ? new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4) : null;
  const covered = new Map<string, number[]>([...tracks.keys()].map((one) => [one, []] as [string, number[]]));
  const cover = () => {
    if (!page || !pixels) return;
    const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight;
    if (pixels.length !== W * H * 4) return;
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    const at = page.getBoundingClientRect();
    const sx = W / Math.max(1, at.width), sy = H / Math.max(1, at.height);
    for (const one of tracks.keys()) {
      const r = workspace.rect(one);
      if (!r) continue;
      const x0 = Math.max(0, Math.floor((r.left - at.left) * sx)), x1 = Math.min(W, Math.floor((r.right - at.left) * sx));
      const yTop = Math.max(0, Math.floor((r.top - at.top) * sy)), yBottom = Math.min(H, Math.floor((r.bottom - at.top) * sy));
      // readPixels counts rows from the bottom.
      const row = (y: number) => H - 1 - y;
      // The background is the pane's commonest colour, not a corner's, which a turned structure may cover.
      const counts = new Map<number, number>();
      for (let y = yTop; y < yBottom; y += 16) for (let x = x0; x < x1; x += 16) {
        const i = (row(y) * W + x) * 4;
        const key = ((pixels[i] >> 3) << 10) | ((pixels[i + 1] >> 3) << 5) | (pixels[i + 2] >> 3);
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      let commonest = 0, most = -1;
      for (const [key, n] of counts) if (n > most) { most = n; commonest = key; }
      const bg = [((commonest >> 10) & 31) * 8 + 4, ((commonest >> 5) & 31) * 8 + 4, (commonest & 31) * 8 + 4];
      let ink = 0, all = 0;
      for (let y = yTop; y < yBottom; y += 4) for (let x = x0; x < x1; x += 4) {
        const i = (row(y) * W + x) * 4;
        all += 1;
        if (Math.abs(pixels[i] - bg[0]) + Math.abs(pixels[i + 1] - bg[1]) + Math.abs(pixels[i + 2] - bg[2]) > 24) ink += 1;
      }
      covered.get(one)!.push(all ? ink / all : 0);
      // The rows the pane draws on up under the strip, read as their own series: the band the glass blurs.
      if (yTop >= 8) {
        let inkAbove = 0, allAbove = 0;
        for (let y = 0; y < yTop; y += 2) for (let x = x0; x < x1; x += 4) {
          const i = (row(y) * W + x) * 4;
          allAbove += 1;
          if (Math.abs(pixels[i] - bg[0]) + Math.abs(pixels[i + 1] - bg[1]) + Math.abs(pixels[i + 2] - bg[2]) > 24) inkAbove += 1;
        }
        if (!covered.has(`${one}:above`)) covered.set(`${one}:above`, []);
        covered.get(`${one}:above`)!.push(allAbove ? inkAbove / allAbove : 0);
      }
    }
  };
  const keep = () => {
    for (const [one, track] of tracks) {
      const viewing = one === pane ? lead : viewOf(one);
      if (one !== pane) viewing?.draw();
      const view = viewing?.getView();
      if (view) {
        if (!view.every(Number.isFinite)) broken += 1;
        track.push(view.slice());
      }
      const camera = viewing?.three;
      if (camera) lenses.get(one)!.push({ projection: camera.type === "PerspectiveCamera" ? "perspective" : "orthographic",
        fov: camera.type === "PerspectiveCamera" ? (camera as Viewer["three"] & { fov: number }).fov : null,
        z: camera.position.z, scale_y: camera.projectionMatrix.elements[5] });
    }
    cover();
    if (exact && page) comparisons.push(compareViews(gl, page, [...tracks.keys()].map(id => {
      const viewing = id === pane ? lead : viewOf(id);
      if (!viewing) throw new Error(`pane ${id} has no live renderer for the exact comparison`);
      return { id, rect: workspace.rect(id)!, draw: () => viewing.draw(true) };
    })));
  };
  let press = 0;
  const attribution = measureFrames(gl);
  try {
    viewer.draw();
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, probe);
    const down = performance.now();
    fire("pointerdown", x0, y0);
    press = performance.now() - down;
    for (let step = 1; step <= steps; step += 1) {
      const x = up ? x0 : x0 + (reach * step) / steps;
      const y = up ? y0 - (reach * step) / steps : y0;
      attribution.before();
      const start = performance.now();
      fire("pointermove", x, y);
      const moved = performance.now();
      viewer.draw();
      const drawn = performance.now();
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, probe);
      const read = performance.now();
      attribution.after();
      samples.push({ step, move: moved - start, draw: drawn - moved, read: read - drawn });
      keep();
      if (step % 30 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
    }
    fire("pointerup", up ? x0 : x0 + reach, up ? y0 - reach : y0);
  } finally {
    attribution.stop();
    workspace.command(pane, "view.set", { camera });
    if (density) {
      if (own) Object.defineProperty(window, "devicePixelRatio", own);
      else delete (window as { devicePixelRatio?: number }).devicePixelRatio;
      refitPageCanvases();
    }
  }
  const quantile = (values: number[], q: number) => {
    const sorted = [...values].sort((a, b) => a - b);
    return Math.round(sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] * 100) / 100;
  };
  const totals = samples.map((one) => one.move + one.draw + one.read);
  const p50 = quantile(totals, 0.5);
  /** The angle between two views' turns, in degrees. */
  const turnBetween = (a: number[], b: number[]) => {
    const dot = Math.abs(a[4] * b[4] + a[5] * b[5] + a[6] * b[6] + a[7] * b[7]);
    return (2 * Math.acos(Math.min(1, dot)) * 180) / Math.PI;
  };
  const leadTurns = (tracks.get(pane) ?? []).slice(1).map((view, at) => turnBetween(tracks.get(pane)![at], view));
  const linked = followers.map((one) => {
    const track = tracks.get(one) ?? [];
    const turns = track.slice(1).map((view, at) => turnBetween(track[at], view));
    const moves = track.slice(1).map((view, at) => [0, 1, 2, 3].map((axis) => view[axis] - track[at][axis]));
    const size = (d: number[]) => Math.hypot(...d);
    const typical = quantile(moves.map(size), 0.5) || 1e-9;
    // A step that goes against the one before it, both of a real size: the picture went back and came again.
    const reversals = moves.slice(1).filter((d, at) => {
      const was = moves[at];
      return size(d) > 0.1 * typical && size(was) > 0.1 * typical && d.reduce((sum, value, axis) => sum + value * was[axis], 0) < 0;
    }).length;
    const ratio = turns.map((turn, at) => (leadTurns[at] > 1e-6 ? turn / leadTurns[at] : 1));
    // Linked panes keep their own framings, so a follower moves in a fixed proportion to the dragged pane: the
    // spread of that proportion over the drag (max / min) is 1 when the follower keeps pace, and grows when its
    // framing drifts while the turn goes on.
    const leadTrack = tracks.get(pane) ?? [];
    const leadMoves = leadTrack.slice(1).map((view, at) => [0, 1, 2, 3].map((axis) => view[axis] - leadTrack[at][axis]));
    const pace = moves.map((d, at) => (leadMoves[at] && size(leadMoves[at]) > 1e-9 ? size(d) / size(leadMoves[at]) : NaN)).filter(Number.isFinite);
    const spread = pace.length ? Math.max(...pace) / Math.max(1e-12, Math.min(...pace)) : null;
    const lens = lenses.get(one) ?? [];
    const jump = (key: "fov" | "z" | "scale_y") => lens.slice(1).reduce((most, now, step) => {
      const was = lens[step][key], value = now[key];
      return was === null || value === null ? most : Math.max(most, Math.abs(value - was) / Math.max(1e-9, Math.abs(was)));
    }, 0);
    const fovs = lens.map(l => l.fov).filter((v): v is number => v !== null);
    return { pane: one, steps: turns.length, reversals, projection: lens[0]?.projection,
      fov_jump_max: fovs.length ? Math.round(jump("fov") * 1e4) / 1e4 : null,
      camera_z_jump_max: Math.round(jump("z") * 1e4) / 1e4, projection_scale_jump_max: Math.round(jump("scale_y") * 1e4) / 1e4,
      fov_range: fovs.length ? [Math.min(...fovs), Math.max(...fovs)].map(v => Math.round(v * 100) / 100) : null,
      turn_ratio_p50: quantile(ratio, 0.5), turn_ratio_max: quantile(ratio, 1),
      pace_p50: pace.length ? quantile(pace, 0.5) : null, pace_spread: spread === null ? null : Math.round(spread * 1000) / 1000 };
  });
  /** Coverage dips, retained for existing readers; these alone do not certify flicker. */
  const flickers = (series: number[], drop = 0.02) => series.slice(1, -1).filter((now, at) => series[at] - now > drop && series[at + 2] - now > drop).length;
  const coverage = Object.fromEntries([...covered].map(([one, series]) => [one, {
    flickers: flickers(series),
    min: series.length ? Math.round(Math.min(...series) * 1000) / 1000 : null,
    max: series.length ? Math.round(Math.max(...series) * 1000) / 1000 : null,
    worst_step: series.length > 1 ? Math.round(Math.max(...series.slice(1).map((now, at) => Math.abs(now - series[at]))) * 1000) / 1000 : null,
  }]));
  return {
    linked, non_finite_views: broken, coverage, lenses: Object.fromEntries(lenses),
    pixels: exact ? { flickers: comparisons.filter(step => Object.values(step).some(p => p.body.changed > 8 || p.band.changed > 8)).length,
      steps: comparisons } : undefined,
    pane, gesture, frames: samples.length, density: density ?? window.devicePixelRatio,
    press_ms: Math.round(press * 100) / 100,
    ...attribution.report(),
    p50_ms: p50, p95_ms: quantile(totals, 0.95), max_ms: quantile(totals, 1), fps: Math.round(1000 / Math.max(p50, 0.01)),
    move_p50_ms: quantile(samples.map((one) => one.move), 0.5), move_max_ms: quantile(samples.map((one) => one.move), 1),
    draw_p50_ms: quantile(samples.map((one) => one.draw), 0.5), read_p50_ms: quantile(samples.map((one) => one.read), 0.5),
    slowest: [...samples].sort((a, b) => b.move + b.draw + b.read - (a.move + a.draw + a.read)).slice(0, 5)
      .map((one) => ({ step: one.step, move: Math.round(one.move * 10) / 10, draw: Math.round(one.draw), read: Math.round(one.read) })),
  };
}
