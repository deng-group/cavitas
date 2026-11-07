import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { openMemoryBrowser } from './package-cdp.mjs';

// Served from an example's installed node_modules, never from repository source.
export const memoryHTML = `<!doctype html><html><head><link rel="icon" href="data:,"><script type="importmap">{"imports":{"@cavitas/core":"/modules/@cavitas/core/dist/index.js","@cavitas/studio":"/modules/@cavitas/studio/dist/index.js"}}</script></head><body style="margin:0"><div id="host" style="width:640px;height:480px"></div><script type="module">
import { mount } from '@cavitas/studio';
import { staticSource } from '@cavitas/core';
const contexts = [];
const originalContext = HTMLCanvasElement.prototype.getContext;
HTMLCanvasElement.prototype.getContext = function(...args) {
  const context = originalContext.apply(this, args);
  if (context && String(args[0]).startsWith('webgl')) contexts.push(new WeakRef(context));
  return context;
};
window.liveContexts = () => contexts.filter((ref) => { const gl = ref.deref(); return gl && !gl.isContextLost(); }).length;
const globals = new Map();
for (const target of [window, document]) {
  const held = new Map(); globals.set(target, held);
  const add = target.addEventListener, remove = target.removeEventListener;
  target.addEventListener = function(type, fn, options) {
    if (!(typeof options === 'object' && options?.once)) {
      const capture = typeof options === 'boolean' ? options : !!options?.capture;
      const key = type + ':' + capture;
      if (!held.has(key)) held.set(key, new Set());
      held.get(key).add(fn);
    }
    return add.call(this, type, fn, options);
  };
  target.removeEventListener = function(type, fn, options) {
    const capture = typeof options === 'boolean' ? options : !!options?.capture;
    held.get(type + ':' + capture)?.delete(fn);
    return remove.call(this, type, fn, options);
  };
}
window.globalListeners = () => [...globals.values()].reduce((sum, held) => sum + [...held.values()].reduce((sum, set) => sum + set.size, 0), 0);
const NativeWorker = window.Worker;
window.workerCounts = { made:0, active:0, factoryCalls:0 };
window.Worker = class extends NativeWorker {
  constructor(...args) { super(...args); workerCounts.made++; workerCounts.active++; }
  terminate() { if (!this.ended) { this.ended = true; workerCounts.active--; } super.terminate(); }
};
window.disposedHandles = [];
window.cycle = async (name, override = false) => {
  const { scene } = await (await fetch('/'+name+'/document.json')).json();
  const options = { source: staticSource('/'+name+'/') };
  if (override) options.workerFactory = () => { workerCounts.factoryCalls++; return new Worker(new URL('./assets/__COMPOSER_WORKER__', import.meta.resolve('@cavitas/studio')), { type:'module' }); };
  const handle = mount(document.querySelector('#host'), scene, options);
  await handle.ready;
  if (name === 'run') await handle.seek(scene.frames.count - 1);
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  handle.dispose();
  window.disposedHandles.push(handle);
};
window.memoryReady = true;
</script></body></html>`;

export async function measureDisposal(chromium, url) {
  const page = await openMemoryBrowser(chromium, url + '/memory.html');
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  try {
    const adapter = await page.evaluate(`(async () => {
      const found = await navigator.gpu?.requestAdapter();
      if (!found) return null;
      return { vendor:found.info.vendor, architecture:found.info.architecture, fallback:found.isFallbackAdapter ?? found.info.isFallbackAdapter ?? null };
    })()`);
    if (process.env.CHROME_ARGS?.includes('--enable-gpu')) {
      assert.equal(adapter?.vendor, 'nvidia', 'memory check uses the held GPU');
      assert.notEqual(adapter.fallback, true);
    }
    const cycles = [];
    for (let cycle = 1; cycle <= 20; cycle++) {
      await page.evaluate("window.cycle('large')");
      await pause(200);
      await page.pageSend('HeapProfiler.collectGarbage');
      await page.pageSend('HeapProfiler.collectGarbage');
      const heap = await page.pageSend('Runtime.getHeapUsage');
      const { processInfo } = await page.send('SystemInfo.getProcessInfo');
      let rss = 0;
      for (const process of processInfo.filter((item) => item.type === 'renderer')) {
        try { rss += Number(readFileSync(`/proc/${process.id}/status`, 'utf8').match(/^VmRSS:\s+(\d+)/m)?.[1] ?? 0) * 1024; }
        catch { /* Process exited between enumeration and sampling. */ }
      }
      assert(rss > 0, 'renderer RSS was measured');
      const record = { cycle, rendererRss:rss, heapUsed:heap.usedSize, backingStorage:heap.backingStorageSize,
        listeners:await page.evaluate('window.globalListeners()'), liveContexts:await page.evaluate('window.liveContexts()'),
        dom:await page.pageSend('Memory.getDOMCounters') };
      assert.equal(record.liveContexts, 0, 'last mount gives its GPU context back');
      cycles.push(record); console.log('dispose ' + JSON.stringify(record));
      assert.equal(await page.evaluate("document.querySelector('#host').shadowRoot?.children.length"), 0);
    }
    writeFileSync('/tmp/cavitas-package-cycles.json', JSON.stringify(cycles, null, 2));
    assert.equal(cycles.at(-1).listeners, cycles[0].listeners, 'global listeners do not accumulate');
    await page.evaluate("window.cycle('run')");
    assert((await page.evaluate('window.workerCounts.made')) > 0, 'stream creates the shipped module worker');
    assert.equal(await page.evaluate('window.workerCounts.active'), 0, 'default worker terminated');
    await page.evaluate("window.cycle('run', true)");
    assert.equal(await page.evaluate('window.workerCounts.factoryCalls'), 1, 'supplied workerFactory used');
    assert.equal(await page.evaluate('window.workerCounts.active'), 0, 'all workers terminated');
    assert.deepEqual(page.errors, []);
    const tolerances = { rendererRss:32*2**20, heapUsed:4*2**20, backingStorage:1*2**20 };
    const delta = {};
    for (const key of Object.keys(tolerances)) {
      delta[key] = Math.max(...cycles.slice(-5).map((item) => item[key])) - Math.max(...cycles.slice(0,5).map((item) => item[key]));
      assert(delta[key] <= tolerances[key], `${key} grew ${delta[key]} bytes (allowance ${tolerances[key]})`);
    }
    return { chrome:page.version, protocol:'raw CDP pipe, Network domain disabled', adapter, sites:1_100_000,
      cycles, tolerances, delta, workers:await page.evaluate('window.workerCounts') };
  } finally { await page.close(); }
}
