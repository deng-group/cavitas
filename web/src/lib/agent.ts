import { onlyRuntime, rootElement, type Runtime } from "../state/runtime";
import { activeSet } from "../settings/widget-sets";
import { useScene } from "../state/store";
import { usePicked, pickedPoints, MAX_PICKED, type PickedAtom } from "../state/picked";
import { usePlayback } from "../state/playback";
import { frameCount, frameIndex, setFrame } from "../state/frame-list";
import { DEFAULT_SETTINGS } from "../state/defaults";
import { currentViewerHandle } from "../viewer/handle";
import { applySettings } from "./bridge";
import { applyKeywords, keywordList } from "./keywords";
import { frameCard } from "./frame-card";
import { askPython, pythonChannel, requestId } from "./pythonChannel";
import { sitesOf } from "../document/sites";
import { useCavitySearch } from "../state/cavities";
import type { CellIndex, MarkFields, SceneDocument, Settings, Vec3 } from "../types";

/**
 * The page's half of the agent channel (`spec/agent/channel.md`).
 *
 * It asks Python over the route a set's member is fetched on (`item`), with an `agent` field the view answers: a
 * `hello`, then `poll`s for commands — held open by a served page's session, and in a notebook asked whenever the
 * widget rings with `pull` — and a `reply` to each. The one thing it says unasked is an `event`: the human's picks
 * (`selection.changed`) or a move to another frame (`frame.changed`). Every command is something a hand already
 * does here: the playhead, the camera, a settings patch, the Selection tab's picks, the marks a picture draws.
 */

export interface AgentCommand {
  seq: number;
  id: string;
  method: string;
  params: Record<string, unknown>;
}

interface Answer {
  ok?: boolean;
  error?: string;
  after?: number;
  commands?: AgentCommand[];
}

/** How long a served page's session may hold one poll, and how long the page waits on it. */
const HOLD_S = 20;
const POLL_TIMEOUT = 30_000;
/** How long a frame must stand before a move to it is an event, so a scrub is one event and not sixty. */
const SETTLE = 250;
const RETRY = 5_000;

/** Where every picked atom is drawn: the cell it is in, as a translation in Å. */
export function pickedAtoms(document: SceneDocument, picks: readonly { site: number; image: CellIndex }[]): PickedAtom[] {
  const { matrix } = document.lattice;
  return picks.slice(0, MAX_PICKED).map(({ site, image }) => ({
    site,
    image,
    offset: [0, 1, 2].map((axis) => image[0] * matrix[0][axis] + image[1] * matrix[1][axis] + image[2] * matrix[2][axis]) as Vec3,
  }));
}

/** The settings that differ from the panel's defaults, which is what a reader needs to rebuild the view. */
export function settingsChanged(settings: Settings, defaults: Settings = DEFAULT_SETTINGS): Partial<Settings> {
  const changed: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(settings)) {
    if (JSON.stringify(value) !== JSON.stringify((defaults as Record<string, unknown>)[key])) changed[key] = value;
  }
  return changed as Partial<Settings>;
}

/** Why these picks name no atom of the document, or null when every one does. */
export function refusedPicks(document: SceneDocument, picks: readonly { site: number; image: CellIndex }[]): string | null {
  const sites = sitesOf(document).length;
  const bad = picks.find(({ site, image }) => !Number.isInteger(site) || site < 0 || site >= sites || image?.length !== 3);
  return bad ? `site ${bad.site} is not one of this scene's ${sites} sites (0 to ${sites - 1}), each with a three-number image` : null;
}

/** The cavities on screen and where a search of them stands: running, following a run's frames, or failed. */
function cavityState(runtime: Runtime, document: SceneDocument) {
  const search = useCavitySearch.of(runtime).getState();
  return {
    count: document.cavities.length,
    running: search.running,
    following: search.following,
    ...(search.progress ? { progress: search.progress } : {}),
    ...(search.failed ? { failed: search.failed } : {}),
    followed: Boolean(document.frames?.cavityTrack) || document.cavities.some((cavity) => cavity.source !== undefined),
  };
}

function state(runtime: Runtime) {
  const { document, title, settings } = useScene.of(runtime).getState();
  const atoms = usePicked.of(runtime).getState().atoms;
  const points = pickedPoints(atoms, runtime);
  const frame = Math.round(frameIndex(runtime));
  const camera = currentViewerHandle(runtime)?.camera();
  return {
    frame,
    ...(document.layers ? { layers: document.layers } : {}),
    camera,
    settings: settingsChanged(settings),
    picked: atoms.map(({ site, image }) => ({ site, image })),
    cavities: cavityState(runtime, document),
    widgets: widgetState(runtime),
    card: frameCard({
      document, title, frame, camera, settings, defaults: DEFAULT_SETTINGS,
      atoms: atoms.map((atom, index) => ({ site: atom.site, image: atom.image, at: points[index] })),
    }),
  };
}

/** Which widgets the scene draws and which it folded into "+N" for want of room, as the dock last laid them out. */
function widgetState(runtime: Runtime): { set: string; shown: string[]; folded: string[] } {
  const layer = rootElement(runtime).querySelector<HTMLElement>(".widget-layer");
  const { settings } = useScene.of(runtime).getState();
  const words = (value: string | undefined) => (value ? value.split(" ") : []);
  return { set: activeSet(settings.widgets).name, shown: words(layer?.dataset.shown), folded: words(layer?.dataset.folded) };
}

/** One command carried out, as its reply's `result`, or an `error` with the `fix` that supplies what it lacked. */
async function carryLayers(command: AgentCommand, runtime: Runtime): Promise<Record<string, unknown>> {
    try {
      const operation = LayerOperationSchema.parse(command.params ?? {}), layers = layersFor(runtime);
      if (operation.operation === "set") await layers.set(operation.id, operation.description);
      else if (operation.operation === "update") await layers.update(operation.id, operation.patch);
      else await layers.remove(operation.id);
      return { result: { layers: layers.snapshot() } };
    } catch (error) { return { error: (error as Error).message, fix: "cavitas layers --help" }; }
}

export function carryOut(command: AgentCommand, runtime: Runtime = onlyRuntime()): Record<string, unknown> | Promise<Record<string, unknown>> {
  const params = command.params ?? {};
  if (command.method === "view.layers") return carryLayers(command, runtime);
  const frames = frameCount(runtime);
  const frame = params.frame as number | undefined;
  if (frame !== undefined && !(Number.isInteger(frame) && frame >= 0 && frame < Math.max(frames, 1))) {
    return { error: `frame ${frame} is not one of this view's ${frames} frames (0 to ${frames - 1})`, fix: "cavitas viewing" };
  }
  if (command.method === "view.state") return { result: state(runtime) };
  if (command.method === "view.keywords") return { result: { keywords: keywordList() } };
  if (command.method === "view.set") {
    // Every typed View keyword, all checked before any is applied; refused by name rather than dropped.
    const options = params.options as Record<string, unknown> | undefined;
    const applied = options ? applyKeywords(runtime, options) : null;
    if (applied && "error" in applied) return applied;
    if (frame !== undefined) setFrame(frame, runtime);
    const camera = params.camera as { angles?: Vec3; offset?: Vec3; zoom?: number } | undefined;
    if (camera) currentViewerHandle(runtime)?.setCamera(camera);
    if (params.settings) applySettings(runtime, { patch: params.settings as Record<string, unknown> });
    return { result: { frame: Math.round(frameIndex(runtime)), camera: currentViewerHandle(runtime)?.camera(), ...(applied ?? {}) } };
  }
  if (command.method === "view.show") {
    const { document } = useScene.of(runtime).getState();
    const picks = (params.picked ?? []) as { site: number; image: CellIndex }[];
    const refused = refusedPicks(document, picks);
    if (refused) return { error: refused, fix: "cavitas viewing  # the view's sites" };
    if (frame !== undefined) setFrame(frame, runtime);
    usePicked.of(runtime).getState().set(pickedAtoms(document, picks));
    return { result: { frame: Math.round(frameIndex(runtime)), picked: picks.length } };
  }
  if (command.method === "view.annotate") {
    currentViewerHandle(runtime)?.setMarks((params.marks ?? {}) as MarkFields);
    return { result: { marks: Object.keys(params.marks ?? {}) } };
  }
  if (command.method === "view.findCavities") {
    // Find cavities as the panel's button runs it, on the frame on screen; a run's frames are then followed in the
    // background. `view.state` says how far it has got (`cavities`).
    const search = useCavitySearch.of(runtime).getState();
    if (search.running) return { error: "a cavity search is already running in this view", fix: "cavitas state  # cavities.running" };
    void search.run({
      ...(typeof params.min_radius === "number" ? { minRadius: params.min_radius } : {}),
      ...(typeof params.min_separation === "number" ? { minSeparation: params.min_separation } : {}),
    });
    return { result: { started: true, frame: Math.round(frameIndex(runtime)) } };
  }
  if (command.method === "view.covering") {
    const handle = currentViewerHandle(runtime);
    if (!handle?.cameraReady()) return { error: "the page has not framed its scene yet", fix: "cavitas viewing  # once the page shows the scene" };
    try {
      return { result: handle.covering(params.target as never, { margin: params.margin as number, marginAngstrom: params.margin_angstrom as number }) };
    } catch (refused) {
      return { error: (refused as Error).message, fix: "cavitas covering --help  # the target forms" };
    }
  }
  return { error: `this page carries out no ${command.method}`, fix: "pip install --upgrade cavitas, then reload the page" };
}

/** Start the channel, where this page has a Python session behind it. Safe to call once, at start-up. */
export function installAgent(runtime: Runtime = onlyRuntime()): void {
  const channel = pythonChannel();
  if (channel === null) return;
  const page = requestId();
  let after = -1;
  let quiet = false;
  const send = (message: Record<string, unknown>, timeout?: number) => {
    const asked = { id: requestId(), agent: { page, channel, frame: Math.round(frameIndex(runtime)), ...message } };
    return askPython("agent", asked, timeout, runtime) as Promise<Answer>;
  };

  const carry = async (commands: AgentCommand[]) => {
    for (const command of commands) {
      after = Math.max(after, command.seq);
      quiet = true;
      const done = command.method === "view.layers" ? await carryLayers(command, runtime) : carryOut(command, runtime);
      quiet = false;
      await send({ kind: "reply", for: command.id, ...done });
    }
  };

  let polling = false;
  let rung = false;
  const pollOnce = async (hold: number) => {
    const answer = await send({ kind: "poll", after, hold }, POLL_TIMEOUT);
    if (answer?.ok) await carry(answer.commands ?? []);
    return Boolean(answer?.ok);
  };
  const answerTheBell = async () => {
    if (polling) {
      rung = true;
      return;
    }
    polling = true;
    do {
      rung = false;
      await pollOnce(0);
    } while (rung);
    polling = false;
  };

  void (async () => {
    const hello = await send({ kind: "hello" });
    if (!hello?.ok) return;
    after = hello.after ?? -1;
    watchTheHuman(runtime, send, () => quiet);
    if (channel === "widget") {
      window.addEventListener("message", (event: MessageEvent) => {
        if ((event.data as { cavitas?: string })?.cavitas === "pull") void answerTheBell();
      });
      return;
    }
    for (;;) {
      if (!(await pollOnce(HOLD_S))) await new Promise((wait) => setTimeout(wait, RETRY));
    }
  })();
}

/** Tell Python when the human picks atoms or settles on another frame; not when a command of its own did. */
function watchTheHuman(runtime: Runtime, send: (message: Record<string, unknown>) => Promise<unknown>, commanded: () => boolean): void {
  const picked = () => usePicked.of(runtime).getState().atoms.map(({ site, image }) => ({ site, image }));
  if (picked().length) void send({ kind: "event", event: "selection.changed", picked: picked() });
  usePicked.of(runtime).subscribe((now, before) => {
    if (now.atoms !== before.atoms && !commanded()) void send({ kind: "event", event: "selection.changed", picked: picked() });
  });
  let shown = Math.round(frameIndex(runtime));
  let timer: ReturnType<typeof setTimeout> | undefined;
  let byCommand = false;
  usePlayback.of(runtime).subscribe(() => {
    byCommand ||= commanded();
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => {
      const frame = Math.round(frameIndex(runtime));
      if (frame !== shown && !byCommand) void send({ kind: "event", event: "frame.changed" });
      shown = frame;
      byCommand = false;
    }, SETTLE);
  });
}
import { layersFor } from "../state/layers";
import { LayerOperationSchema } from "../engine/layers/schema";
