// A memory measurement must not retain every fetched body in a Network inspector.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gpuLaunch } from './gpu-browser.mjs';

export async function openMemoryBrowser(chromium, url) {
  const profile = mkdtempSync(join(tmpdir(), 'cavitas-package-chrome-'));
  const launch = gpuLaunch();
  const full = chromium.executablePath();
  const shell = full.replace(/chromium-(\d+)\/chrome-linux64\/chrome$/, 'chromium_headless_shell-$1/chrome-headless-shell-linux64/chrome-headless-shell');
  const child = spawn(launch.executablePath ?? (existsSync(shell) ? shell : full), [
    '--headless', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage', '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--no-sandbox', '--remote-debugging-pipe', '--no-first-run',
    '--no-default-browser-check', '--disable-background-networking', '--disable-extensions',
    '--disable-sync', '--disable-component-update', `--user-data-dir=${profile}`, ...launch.args,
  ], { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] });
  const pending = new Map(), events = new Map();
  let id = 0, buffer = '', stderr = '', exited = false;
  child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-8000); });
  const ended = new Promise((resolve) => child.once('exit', () => {
    exited = true; resolve();
    for (const task of pending.values()) task.reject(new Error('memory Chromium exited: ' + stderr));
    pending.clear();
  }));
  child.stdio[4].on('data', (chunk) => {
    buffer += chunk.toString();
    let end;
    while ((end = buffer.indexOf('\0')) >= 0) {
      const packet = JSON.parse(buffer.slice(0, end)); buffer = buffer.slice(end + 1);
      if (packet.id) {
        const task = pending.get(packet.id); if (!task) continue;
        pending.delete(packet.id);
        if (packet.error) task.reject(new Error(JSON.stringify(packet.error)));
        else task.resolve(packet.result);
      } else for (const fn of events.get(packet.method) ?? []) fn(packet.params);
    }
  });
  function send(method, params = {}, sessionId) {
    return new Promise((resolve, reject) => {
      const key = ++id;
      const timer = setTimeout(() => { pending.delete(key); reject(new Error(`CDP ${method} timed out: ${stderr}`)); }, 60000);
      pending.set(key, { resolve: (result) => { clearTimeout(timer); resolve(result); }, reject: (error) => { clearTimeout(timer); reject(error); } });
      child.stdio[3].write(JSON.stringify({ id: key, method, params, ...(sessionId ? { sessionId } : {}) }) + '\0');
    });
  }
  async function close() {
    if (!exited) {
      await send('Browser.close').catch(() => {});
      const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
      await ended; clearTimeout(timer);
    }
    rmSync(profile, { recursive: true, force: true });
  }
  try {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const pageSend = (method, params) => send(method, params, sessionId);
    await pageSend('Runtime.enable'); await pageSend('Page.enable');
    await pageSend('Emulation.setDeviceMetricsOverride', { width:640, height:480, deviceScaleFactor:1, mobile:false });
    const errors = [];
    events.set('Runtime.exceptionThrown', [({ exceptionDetails }) => errors.push(exceptionDetails.exception?.description ?? exceptionDetails.text)]);
    const evaluate = async (expression) => {
      const reply = await pageSend('Runtime.evaluate', { expression, awaitPromise:true, returnByValue:true });
      if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text);
      return reply.result.value;
    };
    await pageSend('Page.navigate', { url });
    const deadline = Date.now() + 30000;
    while (!(await evaluate('Boolean(window.memoryReady)'))) {
      if (Date.now() > deadline) throw new Error('memory harness did not load: ' + errors.join('; '));
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return { send, pageSend, evaluate, errors, close, version: (await send('Browser.getVersion')).product };
  } catch (error) { await close(); throw error; }
}
