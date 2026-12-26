import { mountWorkspace } from '../src/index';
import { staticSource } from '../src/core/index';
import { openBesidePage } from '../../desktop/src/open-worker';
import { pageCanvas } from '../src/shell/PaneRoot';
import { measureDrag } from '../../desktop/src/measure-drag';
import type { Viewer } from '../src/viewer/gl/viewer';

export async function start() {
  const host = {
    async open(path: string, signal?: AbortSignal) {
      const opened = await (await fetch('/open?file=' + encodeURIComponent(path), { signal })).json();
      const base = location.origin + '/resource/' + opened.id;
      const loaded = await openBesidePage(base, path, signal);
      return { id: opened.id, title: path, scene: loaded.scene, source: staticSource(base) };
    },
    close(id: string) { void fetch('/close?id=' + id); },
  };
  const handle = mountWorkspace(document.querySelector('#ws') as HTMLElement, host, {});
  await handle.ready;
  const [first, second] = (window as unknown as { files: [string, string] }).files;
  const a = await handle.open(first);
  while (handle.state().tabs.some(tab => tab.status !== 'ready')) await new Promise(requestAnimationFrame);
  const b = await handle.open(second, { split: 'right' });
  while (handle.state().tabs.some(tab => tab.status !== 'ready')) await new Promise(requestAnimationFrame);
  const viewer = (id: string) => handle.pane(id).automation()!.renderer() as Viewer;
  await Promise.all([a, b].map(id => handle.pane(id).automation()!.ready()));
  for (const id of [a, b]) handle.pane(id).automation()!.setSettings({ fog: 0 });
  await new Promise(resolve => setTimeout(resolve, 500));
  const shared = pageCanvas()!;
  const gl = shared.renderer.getContext();
  const canvas = shared.renderer.domElement;
  const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight;
  const read = () => {
    const pixels = new Uint8Array(W * H * 4);
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    return pixels;
  };
  const regions = (id: string) => {
    const rect = handle.rect(id)!, box = canvas.getBoundingClientRect();
    const x = Math.round((rect.left - box.left) * W / box.width);
    const top = Math.round((rect.top - box.top) * H / box.height);
    const width = Math.round(rect.width * W / box.width);
    const height = Math.round(rect.height * H / box.height);
    return { band: [x, 0, width, top], body: [x, top, width, height] };
  };
  const diff = (before: Uint8Array, after: Uint8Array, rect: number[]) => {
    const [left, top, width, height] = rect;
    let changed = 0, maximum = 0, ink = 0;
    for (let y = top; y < top + height; y++) for (let x = left; x < left + width; x++) {
      const at = ((H - 1 - y) * W + x) * 4;
      let delta = 0;
      for (let c = 0; c < 4; c++) delta = Math.max(delta, Math.abs(before[at + c] - after[at + c]));
      if (delta) changed++;
      maximum = Math.max(maximum, delta);
      if (Math.abs(before[at] - 255) + Math.abs(before[at + 1] - 255) + Math.abs(before[at + 2] - 255) > 24) ink++;
    }
    return { changed, maximum, ink, pixels: width * height };
  };
  const homes = [a, b].map(id => viewer(id).getView().slice());
  const frame = () => new Promise(requestAnimationFrame);
  async function flicker(steps: number, rounds: number, gestures = ['rotate', 'pan']) {
    const rows: unknown[] = [];
    let failures = 0, worstBody = 0, worstBand = 0;
    for (let round = 0; round < rounds; round++) for (const leader of [a, b]) for (const gesture of gestures) {
      [a, b].forEach((id, i) => viewer(id).setView(homes[i] as ReturnType<Viewer['getView']>));
      await frame();
      [a, b].forEach(id => viewer(id).pinBudget(1000));
      const box = handle.rect(leader)!;
      const root = document.querySelector('#ws')!.shadowRoot!;
      const x0 = box.left + box.width / 2, y0 = box.top + box.height / 2;
      const target = root.elementFromPoint(x0, y0)!;
      const button = gesture === 'rotate' ? 0 : 2;
      const fire = (type: string, x: number, y: number) => target.dispatchEvent(new PointerEvent(type, {
        pointerId: 71, pointerType: 'mouse', isPrimary: true, button: type === 'pointermove' ? -1 : button,
        buttons: type === 'pointerup' ? 0 : button === 2 ? 2 : 1,
        clientX: x, clientY: y, bubbles: true, cancelable: true, composed: true,
      }));
      fire('pointerdown', x0, y0);
      for (let step = 1; step <= steps; step++) {
        const t = step / steps;
        fire('pointermove', x0 + (gesture === 'rotate' ? box.width * t / 2 : 0), y0 - (gesture === 'pan' ? box.height * t / 2 : 0));
        const began = performance.now();
        for (const id of [a, b]) viewer(id).draw();
        const budgeted = read();
        const budgetedMs = performance.now() - began;
        const whole = [a, b].map(id => viewer(id).drawnWhole);
        for (const id of [a, b]) viewer(id).draw(true);
        const exact = read();
        const panes = [a, b].map((id, i) => {
          const r = regions(id), lens = viewer(id).three as Viewer['three'] & { fov?: number };
          const body = diff(budgeted, exact, r.body), band = diff(budgeted, exact, r.band);
          worstBody = Math.max(worstBody, body.changed); worstBand = Math.max(worstBand, band.changed);
          if (body.changed > 8 || band.changed > 8) failures++;
          return { id, whole: whole[i], body, band, view: viewer(id).getView(), fov: lens.fov ?? null, z: lens.position.z };
        });
        rows.push({ round, leader, gesture, step, budgetedMs, panes });
        if (step % 30 === 0) {
          console.log('STEP ' + JSON.stringify({ round, leader, gesture, step, failures, worstBody, worstBand }));
          await new Promise(resolve => setTimeout(resolve, 0));
        }
      }
      fire('pointerup', x0, y0);
      console.log('STEP ' + JSON.stringify({ round, leader, gesture, failures, worstBody, worstBand }));
      await (window as any).checkpoint?.(rows.slice(-steps));
    }
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    return { rows, summary: { failures, worstBody, worstBand }, width: W, height: H,
      renderer: gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) };
  }
  Object.assign(window, { handle, flicker,
    measureDrag: (id: string, steps: number, gesture: 'rotate' | 'pan') => measureDrag(handle, id, gesture, steps, undefined, true, gesture === 'pan'),
  });
}
