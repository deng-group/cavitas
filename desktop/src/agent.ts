import { measureDrag } from "./measure-drag";
import type { WorkspaceHandle } from "cavitas";
import { flushSync } from "react-dom";
import { choose, invoke, tauri } from "./bridge";
import { diagnostics, sharedCanvas } from "./diagnostics";
import { refitPageCanvases } from "../../web/src/viewer/gl/shared";
import { CloudLink } from "./link";
import { showIssue } from "./issue";
import { provideCloud, type CloudCheck, type CloudSetup, type CloudStep } from "cavitas";

/** The clouds this window is linked to, by host (`spec/desktop/cloud-link.md`). */
const clouds = new Map<string, CloudLink>();
/** Whoever shows the links (the Cloud app) hears of every link made or ended, by a person or an agent. */
const cloudListeners = new Set<() => void>();
const tellCloud = () => { for (const listener of cloudListeners) listener(); };

export async function connectCloud(workspace: WorkspaceHandle, host: string): Promise<CloudLink> {
  const held = clouds.get(host);
  if (held?.up) return held;
  const link = await CloudLink.connect(workspace, host);
  clouds.set(host, link);
  link.listeners.add(tellCloud);
  tellCloud();
  return link;
}

async function disconnectCloud(host: string | undefined): Promise<unknown> {
  const hosts = host ? [host] : [...clouds.keys()];
  for (const name of hosts) {
    await clouds.get(name)?.stop();
    clouds.delete(name);
  }
  tellCloud();
  return { disconnected: hosts };
}

/** Clouds linked before, remembered on this Mac so the Cloud app offers them first. */
const KNOWN_HOSTS = "cavitas.cloud.hosts";
function knownHosts(): string[] {
  try {
    return JSON.parse(localStorage.getItem(KNOWN_HOSTS) ?? "[]") as string[];
  } catch {
    return [];
  }
}

/** What `link_check` answers: did ssh reach the host, and what runs there. */
interface Reach { host: string; reached: boolean; said?: string; service?: "up" | "stale" | "none" }

/** Where `cloud-up.sh` sits in a checkout on the server, as the guide's crontab names it (`docs/cloud.md`). */
const CLOUD_UP = "~/cavitas/web/scripts/cloud-up.sh";

/** ssh's own complaint, in words a person can act on: what went wrong and the one thing to do. */
export function sshTrouble(host: string, raw: string): Pick<CloudStep, "said" | "why" | "fix" | "code"> {
  // ssh's own banners ("** WARNING: connection is not using a post-quantum key exchange…") are not the reason.
  const said = raw.split("\n").map((line) => line.trim()).filter((line) => line && !line.startsWith("**")).join(" ");
  if (/could not resolve hostname|nodename nor servname/i.test(said)) {
    return { said: "unknown host", why: `This Mac knows no host called ${host}.`,
      fix: "Name it in ~/.ssh/config, or type user@address." };
  }
  if (/host key verification failed/i.test(said)) {
    return { said: "host not trusted", why: `This Mac has not accepted ${host}'s host key yet.`,
      fix: "Connect once in Terminal and accept it:", code: `ssh ${host}` };
  }
  if (/permission denied|too many authentication failures/i.test(said)) {
    return { said: "key refused", why: `${host} asked for a password or refused this Mac's key; the app cannot type one.`,
      fix: "Make this work in Terminal without a password (a key in ~/.ssh/config):", code: `ssh ${host} true` };
  }
  if (/timed out|no route to host|network is unreachable|connection refused|connection closed/i.test(said)) {
    return { said: "no answer", why: `${host} did not answer.`,
      fix: "Check you are on the network it needs (a VPN, for a university server), then check again." };
  }
  return { said: "failed", why: said || `ssh ${host} failed.`, fix: "Try it in Terminal to see why:", code: `ssh ${host} true` };
}

/** The steps for `host` from one `link_check`: SSH, then cloud cavitas there; the link step waits for a press. */
export function stepsOf(reach: Reach): CloudCheck {
  const host = reach.host;
  if (!reach.reached) {
    return { host, ok: false, steps: [
      { step: "ssh", state: "failed", ...sshTrouble(host, reach.said ?? "") },
      { step: "service", state: "skipped" },
      { step: "link", state: "skipped" },
    ] };
  }
  const running = reach.service === "up";
  const service: CloudStep = running
    ? { step: "service", state: "ok", said: "running" }
    : { step: "service", state: "failed", said: reach.service === "stale" ? "stopped" : "not running",
      why: reach.service === "stale" ? `Cloud cavitas on ${host} has stopped.` : `Cloud cavitas is not running on ${host}.`,
      fix: `Start it on ${host} from your cavitas checkout; the crontab lines in the guide keep it up:`, code: CLOUD_UP };
  return { host, ok: running, steps: [
    { step: "ssh", state: "ok", said: "reached" },
    service,
    { step: "link", state: running ? "pending" : "skipped" },
  ] };
}

/** The Cloud app in this window's panel: the person's way to what `cavitas link` and `sessions` do. */
export function startCloudApp(workspace: WorkspaceHandle): void {
  provideCloud({
    // Nothing is offered or checked by itself: the person sets a cloud up and presses (user, 2026-11-06: "link should
    // not be automatic and should have gui to set it up").
    hosts: () => knownHosts(),
    clouds: () => invoke<CloudSetup[]>("cloud_list"),
    saveCloud: (cloud, previous) => invoke<CloudSetup[]>("cloud_save", { cloud: { ...cloud, port: cloud.port || null }, previous: previous ?? null }),
    removeCloud: (name) => invoke<CloudSetup[]>("cloud_remove", { name }),
    cloudSettings: (host) => invoke<Record<string, unknown>>("cloud_settings", { host }),
    saveCloudSettings: async (host, settings) => { await invoke("cloud_settings_save", { host, settings }); },
    restartCloud: async (host) => { await invoke("cloud_restart", { host }); },
    chooseKey: async () => (await choose("Choose the SSH key for this cloud"))[0] ?? null,
    check: async (host) => {
      try {
        return stepsOf(await invoke<Reach>("link_check", { host }));
      } catch (failure) {
        // The host was refused before ssh ran: a name that is neither a host of the SSH configuration nor user@address.
        return { host, ok: false, steps: [
          { step: "ssh", state: "failed", said: "not a host", why: String((failure as Error)?.message ?? failure),
            fix: "Type a name from ~/.ssh/config, or user@address." },
          { step: "service", state: "skipped" },
          { step: "link", state: "skipped" },
        ] };
      }
    },
    links: async () => Promise.all([...clouds.values()].map(async (link) => {
      const state = await link.sessions().catch(() => ({ remote: undefined }));
      return { host: link.host, peer: link.peer, up: link.up, remote: state.remote as Record<string, unknown> | undefined };
    })),
    connect: async (host) => {
      await connectCloud(workspace, host);
      try {
        localStorage.setItem(KNOWN_HOSTS, JSON.stringify([host, ...knownHosts().filter((known) => known !== host)].slice(0, 8)));
      } catch {
        // Storage refused: the host is still linked, only not offered first next time.
      }
    },
    disconnect: async (host) => {
      await disconnectCloud(host);
    },
    recent: () => [...clouds.values()].flatMap((link) => link.recent.map((change) => ({ host: link.host, ...change })))
      .sort((a, b) => b.at - a.at),
    subscribe: (listener) => {
      cloudListeners.add(listener);
      return () => cloudListeners.delete(listener);
    },
  });
}

async function cloudState(): Promise<unknown> {
  return { links: await Promise.all([...clouds.values()].map((link) => link.sessions())) };
}

/**
 * The page's half of the app's agent carrier (`spec/agent/channel.md`). Requests from the local socket arrive as
 * `agent-request` events. A pane's message is carried out by the workspace's `command`, the same `carryOut` a
 * notebook's or a served page's message reaches, and the answer goes back on the socket in the hub's own shapes.
 */

interface AgentRequest { id: number; route: string; body: Record<string, unknown> }
type Answer = Record<string, unknown>;

const refused = (error: string, fix: string): Answer => ({ ok: false, error, fix });

/** What the agent's last action was, for the tab strip's mark; empty until an agent acts. */
export const lastAction = { text: "", at: 0, listeners: new Set<(text: string) => void>() };
function acted(text: string) {
  lastAction.text = text;
  lastAction.at = Date.now();
  for (const listener of lastAction.listeners) listener(text);
}

export function startAgent(workspace: WorkspaceHandle, runs: Map<string, { run: string; sites: number }>, changing: (pane: string) => boolean): void {
  void tauri.event.listen<AgentRequest>("agent-request", ({ payload }) => {
    void workspace.ready
      .then(() => answer(workspace, runs, changing, payload))
      .catch((error: unknown) => refused(String((error as Error)?.message ?? error), "cavitas viewing"))
      .then((reply) => invoke("agent_reply", { id: payload.id, answer: reply }));
  }).then(() => invoke("agent_listening"));
  for (const type of ["frame", "selection", "change"] as const) {
    workspace.on(type, (event) => {
      const detail = (event ?? {}) as Record<string, unknown>;
      const name = type === "change" ? "tab.changed" : `${type}.changed`;
      void invoke("agent_event", { event: { event: name, view: detail.pane ?? null, ...detail } });
    });
  }
}

function describe(workspace: WorkspaceHandle, runs: Map<string, { run: string; sites: number }>) {
  return workspace.state().tabs.map((tab) => ({
    view: tab.pane, title: tab.title, run: runs.get(tab.id)?.run ?? "", frames: tab.frames,
    sites: runs.get(tab.id)?.sites ?? 0, pages: [{ page: "app", channel: "app", seen_s: 0 }],
  }));
}

async function answer(workspace: WorkspaceHandle, runs: Map<string, { run: string; sites: number }>, changing: (pane: string) => boolean, request: AgentRequest): Promise<Answer> {
  const { route, body } = request;
  let params = (body.params ?? {}) as Record<string, unknown>;
  if (route === "views") return { host: "", pid: 0, views: describe(workspace, runs) };
  if (route === "call") {
    const pane = (body.view as string | null) ?? workspace.state().focused;
    if (!pane) return refused("no structure is open in the app", "cavitas open PATH");
    if (!workspace.state().tabs.some((tab) => tab.pane === pane)) return refused(`no pane is called ${pane}`, "cavitas viewing");
    const method = String(body.method ?? "");
    const tab = workspace.state().tabs.find((tab) => tab.pane === pane)!;
    if (tab.status !== "ready") return refused("the scene is still building", `wait for ${pane} to finish opening, then try again; cavitas state shows its status`);
    if (method === "view.capture") {
      const automation = workspace.pane(pane).automation() as { capture(o?: unknown): Promise<string> } | undefined;
      const options = paneCapture(workspace, pane);
      if (!automation || !options) return refused(`pane ${pane} is not on screen`, "cavitas focus " + pane);
      const uri = await automation.capture(options);
      acted(`captured ${pane}`);
      return { ok: true, view: pane, result: { png: uri.slice(uri.indexOf(",") + 1) } };
    }
    // A message that names atoms waits for the run's identity (`spec/desktop/launch.md`, user "a").
    const unnamed = (method === "selection.get" || method === "view.show") && !runs.get(workspace.state().tabs.find((tab) => tab.pane === pane)!.id)?.run;
    if (unnamed) return refused("this run's identity (its RunId) is still being computed, so atoms cannot be named yet", "wait a moment, then ask again: cavitas viewing");
    // A run whose cell changes is a scene per frame: the frame is reached first, as the left list reaches it (the
    // scene asked of the session and put in the pane), then the rest applies.
    if (changing(pane) && params.frame !== undefined) {
      try { await workspace.pane(pane).seek(params.frame as number); } catch (error) { return refused((error as Error).message, "cavitas viewing"); }
      params = { ...params };
      delete params.frame;
    }
    if (method === "selection.get") {
      const state = await workspace.command(pane, "view.state", {});
      if ("error" in state) return { ok: false, ...state };
      const shown = state.result as { frame: number; picked: { site: number; image: number[] }[] };
      const run = runs.get(workspace.state().tabs.find((tab) => tab.pane === pane)!.id)?.run ?? "";
      return { ok: true, view: pane, result: { selections: shown.picked.map((atom) => ({ run, frame: shown.frame, ...atom })) } };
    }
    const done = await workspace.command(pane, method, params);
    if ("error" in done) return { ok: false, ...done };
    if (method !== "view.state" && method !== "view.keywords") acted(`${method.replace("view.", "")} on ${pane}`);
    return { ok: true, view: pane, result: done.result };
  }
  if (route === "app") {
    const method = String(body.method ?? "");
    const result = await appMethod(workspace, method, params);
    if (result && typeof result === "object" && "error" in (result as Answer)) return { ok: false, ...(result as Answer) };
    if (method !== "app.state") acted(method);
    return { ok: true, result };
  }
  return refused(`no route is called ${route}`, "cavitas help");
}

async function appMethod(workspace: WorkspaceHandle, method: string, params: Record<string, unknown>): Promise<unknown> {
  const pane = params.pane as string | undefined;
  const needPane = () => {
    if (!pane || !workspace.state().tabs.some((tab) => tab.pane === pane)) throw new Error(`no pane is called ${pane ?? "(none)"}; cavitas viewing lists them`);
    return pane;
  };
  switch (method) {
    case "app.state":
      return workspace.state();
    case "tab.open": {
      if (typeof params.path !== "string") return refused("tab.open needs a path", "cavitas open PATH");
      const split = params.split as "right" | "down" | undefined;
      return { pane: await workspace.open(params.path, { group: params.group as string | undefined, split }) };
    }
    case "tab.close": workspace.close(needPane()); return { closed: pane };
    case "tab.focus": workspace.focus(needPane()); return { focused: pane };
    case "tab.window": workspace.newWindow(needPane()); return { moved: pane };
    case "group.split": {
      const direction = params.direction;
      if (direction !== "right" && direction !== "down") return refused("group.split takes direction right or down", "cavitas split PANE right");
      workspace.split(needPane(), direction);
      return workspace.state();
    }
    case "group.set": {
      const distribution = params.distribution as "leading" | "normalize" | undefined;
      if (distribution !== undefined && distribution !== "leading" && distribution !== "normalize")
        return refused(`frames are leading or normalize, not ${distribution}`, "cavitas group --frames normalize");
      workspace.set({ distribution, link: params.link as Record<string, boolean> | undefined });
      const { distribution: now, link } = workspace.state();
      return { distribution: now, link };
    }
    case "link.connect": {
      if (typeof params.host !== "string") return refused("link.connect needs a host, a name of the account's SSH configuration", "cavitas link cluster");
      const link = await connectCloud(workspace, params.host);
      return await link.sessions();
    }
    case "link.disconnect": return await disconnectCloud(params.host as string | undefined);
    case "link.state": return await cloudState();
    case "app.capture": return await captureWindow(workspace);
    case "app.issue": {
      const shown = await showIssue({ title: params.title as string | undefined, text: params.text as string | undefined });
      if (!shown) return refused("the app has shown no error to report", "cavitas issue --title TITLE --text TEXT");
      return { ...shown, shown: true, submitted: false };
    }
    case "app.graphics": return await diagnostics();
    case "app.measure": {
      const which = pane ?? workspace.state().focused;
      const frames = Number(params.frames ?? 240);
      const density = params.density == null ? undefined : Number(params.density);
      if (params.gesture === "open") return await measureOpen(workspace, params.path, params.cancel_after_ms as number | undefined, params.task_probe === true);
      if (workspace.state().tabs.find((tab) => tab.pane === which)?.status !== "ready")
        return refused("the scene is still building", "wait for the tab to finish opening; cavitas state shows its status");
      if (params.gesture === "rotate" || params.gesture === "pan") return await measureDrag(workspace, which, params.gesture, frames, density, params.exact === true, params.direction === "up");
      return await measure(workspace, which, frames, density);
    }
    default: return refused(`the app carries out no ${method}`, "cavitas manual  # every message");
  }
}

/**
 * What opening a file costs, by stage, as a person's open goes (`spec/desktop/workspace.md`, "A file opens at once"):
 * the tab is in the strip at `shown_ms`; the host reads the file (`host`), the large columns are fetched (`pieces`), the
 * tab is made (`pane`), and the scene is built, framed and its programs compiled (`picture`, from the ask). A window
 * behind other apps draws nothing, so `picture` there is the scene built and ready to draw; `first_draw_ms` then draws
 * it once outright and waits for the GPU, as `measure` does.
 */
async function measureOpen(workspace: WorkspaceHandle, path: unknown, cancelAfter?: number, taskProbe = false): Promise<unknown> {
  if (typeof path !== "string" || !path) return refused("measure --gesture open needs a path", "cavitas measure --gesture open PATH");
  const began = performance.now();
  let tickAt = began, longestGap = 0, ticking = true;
  // Occluded WKWebView clamps DOM timers to a second. An opt-in MessageChannel probe measures actual page
  // stalls independently of that clock; keep it out of ordinary speed measurements because it occupies a core.
  const pulse = taskProbe ? new MessageChannel() : null;
  let pulsedAt = began, pulseGap = 0;
  if (pulse) {
    pulse.port1.onmessage = () => {
      const now = performance.now(); pulseGap = Math.max(pulseGap, now - pulsedAt); pulsedAt = now;
      if (ticking) pulse.port2.postMessage(0);
    };
    pulse.port2.postMessage(0);
  }
  const stopPulse = () => {
    pulseGap = Math.max(pulseGap, performance.now() - pulsedAt);
    pulse?.port1.close(); pulse?.port2.close();
  };
  const tick = () => {
    const now = performance.now();
    longestGap = Math.max(longestGap, now - tickAt);
    tickAt = now;
    if (ticking) setTimeout(tick, 0);
  };
  setTimeout(tick, 0);
  let pane = "";
  let stages: Record<string, unknown> = {};
  let readAt = 0;
  let resolveRead = () => {};
  let rejectRead = (_error: unknown) => {};
  const readDone = new Promise<void>((resolve, reject) => { resolveRead = resolve; rejectRead = reject; });
  void readDone.catch(() => {});
  const stopError = workspace.on("error", rejectRead);
  const stopRead = workspace.on("read", (event) => {
    const said = event as { path: string; ms: Record<string, unknown> };
    if (said.path === path) { stages = said.ms; readAt = performance.now() - began; resolveRead(); }
  });
  let stopOpened = () => {};
  const opened = new Promise<Record<string, unknown>>((resolve) => {
    stopOpened = workspace.on("opened", (event) => {
      const said = event as { pane: string; ms: Record<string, unknown> };
      if (!pane || said.pane !== pane) return;
      stopOpened();
      resolve(said.ms);
    });
  });
  const shown = new Promise<number>((resolve) => {
    const stop = workspace.on("change", () => { stop(); resolve(performance.now() - began); });
  });
  pane = await workspace.open(path);
  const returned = performance.now() - began;
  if (cancelAfter !== undefined && Number.isFinite(cancelAfter) && cancelAfter >= 0) {
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, cancelAfter - returned)));
    const closing = performance.now();
    workspace.close(pane);
    const closeMs = performance.now() - closing;
    stopRead(); stopError(); ticking = false;
    stopOpened(); stopPulse();
    longestGap = Math.max(longestGap, performance.now() - tickAt);
    return { pane, cancelled: true, close_ms: Math.round(closeMs), close_late_ms: Math.round(closing - began - cancelAfter),
      longest_task_ms: Math.round(longestGap), tab_present: workspace.state().tabs.some((tab) => tab.pane === pane),
      ...(pulse ? { task_probe_ms: Math.round(pulseGap) } : {}),
      resources: await invoke("opening_resources") };
  }
  await readDone.catch((error) => { ticking = false; stopPulse(); stopOpened(); throw error; })
    .finally(() => { stopRead(); stopError(); });
  // Measure construction in an occluded WKWebView too; its animation clock can be suspended indefinitely.
  flushSync(() => {});
  // A window behind other apps gets few animation frames and may build nothing for a long while: the picture is
  // waited for 25 s, inside the command's minute.
  const ms = await Promise.race([opened, new Promise<null>((resolve) => setTimeout(() => resolve(null), 25_000))]);
  longestGap = Math.max(longestGap, performance.now() - tickAt);
  ticking = false;
  stopOpened(); stopPulse();
  const automation = workspace.pane(pane).automation() as { renderer(): unknown; opening(): Record<string, number> } | undefined;
  const viewer = automation?.renderer() as { draw(exact?: boolean): void } | null | undefined;
  const gl = sharedCanvas()?.getContext("webgl2");
  let firstDraw: number | null = null;
  let firstDrawCpu: number | null = null;
  if (viewer && gl) {
    const probe = new Uint8Array(4);
    const start = performance.now();
    viewer.draw(true);
    firstDrawCpu = Math.round(performance.now() - start);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, probe);
    firstDraw = Math.round(performance.now() - start);
  }
  return { pane, path, shown_ms: Math.round(await shown), tab_ms: Math.round(returned), read_ms: Math.round(readAt), ...stages, ...(ms ?? { picture: null }),
    build: Object.fromEntries(Object.entries(automation?.opening() ?? {}).map(([key, value]) => [key, Math.round(value)])),
    longest_task_ms: Math.round(longestGap), ...(pulse ? { task_probe_ms: Math.round(pulseGap) } : {}), first_draw_ms: firstDraw, first_draw_cpu_ms: firstDrawCpu };
}

/**
 * What a frame of a pane costs while it turns: one whole turn about the vertical in `frames` steps, each step drawn
 * as the screen draws it (the planned frame, not the exact one) and timed to the GPU's completion by a one-pixel
 * read. It is the cost of a frame, so it holds whether the window is seen or not; the rate a
 * person sees is this capped by the display. The camera is put back after.
 *
 * Each step's submission (`draw`) and its wait for the GPU (`read`) are kept apart, with the buffer actually drawn
 * and the slowest steps in order, so a slow frame can be told CPU from GPU (astra, `consult/astra-frame-answer.md`).
 * `density` draws the canvas at that many device pixels per CSS pixel for the turn, to price the pixels; the page's
 * own density comes back after.
 */
async function measure(workspace: WorkspaceHandle, pane: string | null, frames: number, density?: number): Promise<unknown> {
  if (!pane || !workspace.state().tabs.some((tab) => tab.pane === pane)) return refused("no structure is open in the app", "cavitas open PATH");
  const steps = Math.min(Math.max(Math.round(frames) || 240, 10), 2400);
  const automation = workspace.pane(pane).automation() as { renderer(): unknown; ready(): Promise<void> } | undefined;
  await automation?.ready(); // a scene still building would be timed drawing nothing
  const viewer = automation?.renderer() as { draw(exact?: boolean): void } | null | undefined;
  const gl = sharedCanvas()?.getContext("webgl2");
  if (!viewer || !gl) return refused(`pane ${pane} has no scene drawn yet`, "cavitas viewing");
  const before = await workspace.command(pane, "view.state", {});
  if ("error" in before) return before;
  const camera = (before.result as { camera: { angles: number[] } }).camera;
  const own = Object.getOwnPropertyDescriptor(window, "devicePixelRatio");
  // A page behind other windows is never told its box changed, so the canvas is asked to refit outright.
  const refit = async () => {
    refitPageCanvases();
    await new Promise((resolve) => setTimeout(resolve, 100));
  };
  if (density) {
    Object.defineProperty(window, "devicePixelRatio", { value: density, configurable: true });
    await refit();
  }
  const probe = new Uint8Array(4);
  let buffer = "";
  const steps_: { step: number; angle: number; draw: number; read: number; afterYield: boolean }[] = [];
  try {
    for (let step = 0; step <= steps; step += 1) {
      const angle = (360 * step) / steps;
      workspace.command(pane, "view.set", { camera: { angles: [camera.angles[0], camera.angles[1] + angle, camera.angles[2]] } });
      const start = performance.now();
      viewer.draw();
      const drawn = performance.now();
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, probe);
      const read = performance.now();
      if (step === 1) buffer = `${gl.drawingBufferWidth}x${gl.drawingBufferHeight}`;
      // The first frame pays for any compile, and is left out.
      if (step) steps_.push({ step, angle: Math.round(angle), draw: drawn - start, read: read - drawn, afterYield: step % 30 === 1 });
      if (step % 30 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
    }
  } finally {
    workspace.command(pane, "view.set", { camera });
    if (density) {
      if (own) Object.defineProperty(window, "devicePixelRatio", own);
      else delete (window as { devicePixelRatio?: number }).devicePixelRatio;
      await refit();
    }
  }
  const quantile = (values: number[], q: number) => {
    const sorted = [...values].sort((a, b) => a - b);
    return Math.round(sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] * 100) / 100;
  };
  const totals = steps_.map((one) => one.draw + one.read);
  const p50 = quantile(totals, 0.5);
  const slowest = [...steps_].sort((a, b) => b.draw + b.read - (a.draw + a.read)).slice(0, 5)
    .map((one) => ({ ...one, draw: Math.round(one.draw), read: Math.round(one.read) }));
  return {
    pane, frames: steps_.length, backend: "webgl2", buffer, density: density ?? window.devicePixelRatio,
    p50_ms: p50, p95_ms: quantile(totals, 0.95), max_ms: quantile(totals, 1), fps: Math.round(1000 / Math.max(p50, 0.01)),
    draw_p50_ms: quantile(steps_.map((one) => one.draw), 0.5), read_p50_ms: quantile(steps_.map((one) => one.read), 0.5), slowest,
  };
}


/**
 * The capture a pane takes as it stands: its own size, at the density the window's shared canvas draws it at
 * (`viewer/screenshot.ts`), never resized, so nothing is drawn twice.
 */
function paneCapture(workspace: WorkspaceHandle, pane: string): { scale: number; crop: boolean } | null {
  return workspace.rect(pane) ? { scale: 1, crop: false } : null;
}

/** Every pane on screen, drawn where it stands in the window, as one PNG. */
async function captureWindow(workspace: WorkspaceHandle): Promise<unknown> {
  const scale = window.devicePixelRatio || 1;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(window.innerWidth * scale);
  canvas.height = Math.round(window.innerHeight * scale);
  const context = canvas.getContext("2d")!;
  for (const group of workspace.state().groups) {
    if (!group.active) continue;
    const box = workspace.rect(group.active);
    const automation = workspace.pane(group.active).automation() as { capture(o?: unknown): Promise<string> } | undefined;
    const options = paneCapture(workspace, group.active);
    if (!box || !automation || !options) continue;
    const image = new Image();
    image.src = await automation.capture(options);
    await image.decode();
    context.drawImage(image, box.left * scale, box.top * scale, box.width * scale, box.height * scale);
  }
  const uri = canvas.toDataURL("image/png");
  return { png: uri.slice(uri.indexOf(",") + 1) };
}
