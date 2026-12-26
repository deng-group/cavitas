import type { CameraFrame } from "../viewer/frame";
import { onlyRuntime, type Runtime } from "../state/runtime";
import { startNow } from "./wake";
import { pageFeaturesStarted } from "../feature/installed";
import { contributedNamed, propertyRefusal, useContributed, writeContributed, type ContributedSetting } from "../feature/settings";
import { SettingsSchema } from "../settings/schema";
import { playheadOf } from "../sync/playhead";
import { currentPlayback, drawBetween } from "../viewer/playback";
import { usePlayback, sceneFrames, frameArrival } from "../state/playback";
import { poseContact } from "./contacts";
import { useSelection, selectionOf } from "../state/selection";
import { PANEL_PLACES, useScene, type PanelPlace } from "../state/store";
import { placeOf, useFeatures } from "../feature/registry";
import { useLayerList } from "../state/layers";
import { currentViewerHandle } from "../viewer/handle";
import { useCamera } from "../state/camera";
import { EMPTY_PLAN, type MarkPlan } from "../viewer/mark-scene";
import { marksTaken, printTimeline, timelineRow, whenComplete, type TimelineRow } from "./timeline";
import { inPane } from "../shell/protocol";
import { playbackReport, probe, type Probe } from "./probe";
import type { MarkFields, Settings } from "../types";
import type { GroupLooks } from "../viewer/gl/scene";
import { planeOf } from "../viewer/cut-plane";
import { drawnCells } from "./cells";
import { chosenPrimitives, type Chosen } from "../viewer/gl/primitives";
import { captureWebGpu, drawnBy, loseWebGpu, timeWebGpu, webGpuBytes, webGpuCard, type Drawn } from "../viewer/gpu/backend";
import { testDevice, type TestOptions } from "../viewer/points/device-test";
import type { DeviceProfile } from "../viewer/points/device-profile";
import { pointsReport } from "../viewer/points/eligible";
import type { Timing } from "../viewer/gpu/drawer";
import type { FillReport } from "../state/stream-fill";
import type { TargetItem } from "../viewer/covering";
import type { CoveringOptions } from "../viewer/covering-live";
import { hitAt, type Hit } from "../viewer/hit";

/** What a capture may override; everything else is the Image fold's setting. */
export interface CaptureOptions {
  scale?: number;
  transparent?: boolean;
  crop?: boolean;
  margin?: number;
  /** CSS pixels an uncropped still gains either side, for an outside legend, when its caller trims it afterwards. */
  room?: number;
  /** Device pixels per CSS pixel to draw at, in place of the page's own (`ScreenshotOptions.density`). */
  density?: number;
  fill?: boolean;
  /** For browser pixel comparisons; ordinary captures choose a safe tile size. */
  tileSize?: number;
  /** `"all"`, `"scene"` (no axis display) or `"axes"` (the axis display alone); see `ScreenshotOptions.part`. */
  part?: "all" | "scene" | "axes";
}

/** The viewer's settings by name, and those of features. */
export type SettingsPatch = Partial<Settings> & Record<string, unknown>;

/**
 * The handle an outside driver works this page through.
 *
 * A screen recorder, a figure script and the browser checks all want the same
 * three things: put the playhead on frame *n*, put the cursor on member *n*,
 * and get the chrome out of the picture. Doing that by typing into the panel's
 * own fields means the panel has to be open and therefore in the capture,
 * which is the opposite of what a frame grab wants.
 *
 * So it is one small named object rather than a set of selectors to guess at.
 * Everything on it is something the interface already does; nothing here
 * reaches past what a keypress can reach, and the page behaves identically
 * whether or not anybody calls it.
 */
export interface Automation {
  /** How many frames this page carries. 0 when it carries no sequence. */
  readonly frames: number;
  /** How many members the set has. 0 when the page is a single scene. */
  readonly members: number;
  /** Put the playhead on a frame, counted from zero. */
  setFrame(index: number): void;
  /**
   * Park the picture part of the way from one frame to the next, and say
   * whether it could be.
   *
   * For a recorder or a test that needs a reachable, repeatable in-between.
   * The playhead itself is not moved: a frame number on the panel is a frame
   * that was computed, and there is no such frame halfway between two. Nothing
   * on any default path calls this, and no in-between is ever written to a
   * file.
   */
  setPhase(from: number, to: number, phase: number): boolean;
  /** Put the cursor on a member of the set, counted from zero. */
  setMember(index: number): void;
  /**
   * Show or hide the settings panel, and, given a place, put it there as a tap on its tile would: `setPanel(true,
   * "properties")`. A place is one of `PANEL_PLACES` (`state/store.ts`): "home", a tile ("cavities", "structure",
   * "selection", "summary", "properties", "scene", "export", "settings") or a page under Settings ("preferences",
   * "interaction", "cache", "cloud", "features", "widgets"), "layers" where a layer is drawn, or "feature:" and a running feature's
   * id. Any other place is refused with an error naming them.
   */
  setPanel(open: boolean, place?: PanelPlace): void;
  /** The panel's settings as they stand. */
  settings(): Settings;
  /** Move settings the way the panel's own controls do, so they travel as a hand's would. One of a feature is named `<id>.<name>`, or by its Python keyword. A name there is none of moves nothing and is refused. */
  setSettings(patch: SettingsPatch): void;
  /** The camera as the Scene app's fields read it: angles in degrees, offset in ångström, zoom against the opening framing. */
  camera(): CameraFrame | null;
  /** Move the camera as those fields do; a linked split moves its other panes with it. Partial: what is left out stays. Asked before the scene is framed, it is where the scene opens. */
  setCamera(camera: Partial<CameraFrame>): void;
  /** Show or hide the list of members. */
  setList(open: boolean): void;
  /** Open the Lattice box page (where a left drag moves the box), or leave it. */
  setBoxPage(open: boolean): void;
  /** Open the Cut plane page (where a left drag turns the plane), or leave it. */
  setCutPage(open: boolean): void;
  /** The plane the scene is cut by now, in world coordinates, or null for no cut (`viewer/cut-plane.ts`). */
  cutPlane(): { normal: [number, number, number]; point: [number, number, number] } | null;
  /**
   * Take everything that is not the picture off the canvas, or put it back.
   *
   * A frame grab wants the scene and the landmarks that belong to it — the
   * gizmo, the caption if there is one — and nothing that is a control: no
   * panel, no button parked over the corner of the structure. Hiding them one
   * at a time from outside means knowing which they are, which is this page's
   * business and not a driver's.
   *
   * The camera is re-fitted on the way, because the opening framing centres
   * the structure in the canvas *beside* an open panel; with the panel gone
   * that centre is no longer the middle of the picture.
   */
  setChrome(visible: boolean): void;
  /** The frame's own caption, as Python wrote it. */
  caption(index: number): string;
  /**
   * The picture the Export tab writes, handed back instead of downloaded.
   *
   * A driver outside the page can screenshot the canvas element for itself, and
   * what it gets is the canvas: opaque, the whole window's shape, and the gizmo
   * still in the corner. A figure wants the scene — its own alpha, trimmed to
   * itself — and the alpha is solved from two opaque captures that only the
   * renderer can take. So it is offered here rather than reimplemented on the
   * far side of the wire, where it would be a second implementation of the one
   * piece of this that is easy to get subtly wrong.
   *
   * Anything left out is the setting the Image fold is on, so a capture taken
   * by a script and one taken by hand are the same picture. Empty string before
   * the scene is drawn. A fetched frame's preview is waited out, and refused
   * by name after two minutes (`whenExact`).
   */
  capture(options?: CaptureOptions): Promise<string>;
  /**
   * Resolves once the picture has stopped changing: the scene built and
   * framed, its programs compiled, the last draw at full detail, of a
   * fetched frame's own coordinates rather than its preview and with its density
   * marched whole, and no draw for `QUIET_FRAMES` frames and `QUIET_MS`. A driver waits on this before a
   * capture instead of sleeping for as long as the slowest scene might take.
   * A picture that never rests (playback, spin) resolves after `SETTLE_LATEST_MS`.
   */
  settled(): Promise<void>;
  /**
   * Resolves once the scene is built and framed on a context the GPU has not
   * taken away, its programs compiled and the page's face loaded: all a still needs from a page that opened with its
   * controls already off (`panelOpen`, `showPanelToggle` and `showChrome`
   * false), whose opening framing is the picture's own. A still draws exactly,
   * whatever the live drawing has reached, so it need not wait for the picture
   * to stop changing. A page that opened with its panel is framed again when the
   * panel goes, and waits on `settled()` instead. The page's features have started by then, or failed to;
   * one still at work after ten seconds is not waited for.
   */
  ready(): Promise<void>;
  opening(): Record<string, number>;
  /**
   * The viewer itself, for a driver that is measuring rather than driving.
   *
   * Every claim about what a frame costs is a claim about this object — where
   * the camera is, what the canvas is running on, how long a draw takes — and
   * none of it is reachable from the outside otherwise. A handle that can set a
   * frame but not measure the cost of setting one is half a handle, and the
   * measurements would be guesses.
   *
   * Nothing in this app reaches for it this way; see `viewer/gl/viewer.ts` for
   * what it is. Null before the scene is built.
   */
  renderer(): unknown;
  /**
   * How many of the scene's twinned meshes the last frame drew as points,
   * atom quads, stick triangles and stick quads, and the bond policy the page
   * booted with (`viewer/gl/primitives.ts`). Null before the first frame.
   */
  primitives(): Chosen | null;
  /** Which backend drew the last frame and, where WebGL did, why not WebGPU (`viewer/gpu/backend.ts`). */
  renderedBy(): Drawn & ReturnType<typeof pointsReport>;
  /** The WebGPU device destroyed as a lost one is, to check what follows; nothing where WebGPU has drawn nothing. */
  loseWebGpu(): void;
  /** The last WebGPU frame drawn again, culled unless `whole`, as RGBA rows top first; null where WebGPU has drawn nothing. */
  webGpuPicture(whole?: boolean): Promise<{ width: number; height: number; pixels: Uint8Array } | null>;
  /** The GPU time of the WebGPU frame `work` draws (a `draw` call), in all and per pass, or null where WebGPU draws none. */
  webGpuTime(work: () => void): Promise<Timing | null>;
  /** The bytes the WebGPU drawer holds on the card, by what they hold (rows, positions, shapes, culling, targets); null where WebGPU has drawn nothing. */
  webGpuBytes(): Record<string, number> | null;
  /** This machine measured on generated scenes (`spec/rendering/device-profile.md`); nothing is kept. */
  testDevice(options?: TestOptions): Promise<DeviceProfile>;
  /**
   * Every atom the scene is drawing, in world coordinates.
   *
   * Beside `renderer` and for the same reason: the positions live in a texture
   * on the card and each drawn instance carries an index into it, so there is
   * nothing on the page for a driver to read them off. Empty before the scene
   * is built.
   */
  points(): readonly [number, number, number][];
  /** The atom or the layer's piece drawn at a point of the canvas, in CSS pixels from its top left (`viewer/hit.ts`); null over neither. */
  hit(x: number, y: number): Promise<Hit | null>;
  /** Molecules of a part with `edge_copies="one"` drawn with no whole copy, whose every piece therefore keeps the edge. */
  outlineFragments(): { part: string; sites: number[] }[];
  /**
   * The lattice box as the camera stands, in CSS pixels of the canvas: the bounds of its projected corners,
   * the same at any density and with nothing drawn. Null before the scene is framed.
   */
  cellBox(): { left: number; top: number; right: number; bottom: number } | null;
  /**
   * Lay arrows, legends and text over the scene's own for every picture from now on, in the document's own
   * fields (`arrows`, `arrowLegend`, `legend`, `text`, `atomText`, `cavityText`), which Python's
   * `cavitas.stills` writes. A picture inks them and the live canvas shows their text; the scene is not rebuilt.
   */
  setMarks(marks: MarkFields): void;
  /**
   * What draws this page: the WebGL renderer the browser reports, such as
   * `ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device ...))` for a CPU, so a
   * script can say how its picture was drawn. Empty when the browser hides it.
   */
  gpu(): string;
  /**
   * The motion arrows a picture of this frame inks, and the ones it leaves out with why (`viewer/arrows.ts`).
   * `"painted"` returns the ones the last saved picture actually inked, in its CSS pixels, so a check of the
   * picture reads what is on it.
   */
  arrows(which?: "live" | "painted"): { marks: unknown[]; omitted: { site: number; reason: string }[]; legend?: unknown };
  /** The text labels (Python's `text=`) a picture of this frame inks (`viewer/labels.ts`), and the ones left out with why; `"painted"` as for `arrows`. */
  text(which?: "live" | "painted"): { labels: unknown[]; omitted: { text: string; reason: string }[] };
  /** The text printed on atoms (Python's `atom_text=`) a picture of this frame inks, and the atoms left out with why. */
  atomText(which?: "live" | "painted"): { texts: unknown[]; omitted: { site: number; reason: string }[] };
  /** The text printed on cavity markers (Python's `cavity_text=`) a picture of this frame inks, and the cavities left out with why. */
  cavityText(which?: "live" | "painted"): { texts: unknown[]; omitted: { label: string; reason: string }[] };
  /**
   * The text the live canvas shows over the scene now (`viewer/live-text.ts`): every `text=` label, shape `text`,
   * `atom_text` and `cavity_text` in view, each with its kind, its anchor and box in CSS pixels of the canvas, size,
   * colour, border colour and the border's reach in em.
   */
  shownText(): unknown[];
  /**
   * What stands in front of `target` on the canvas now (`spec/figure/covering.md`): atoms, sticks, shapes and cavity
   * markers nearer the camera than the target where they overlap its footprint, grown by `margin` CSS px or
   * `marginAngstrom` Å. The same result `view.covering` and `cavitas.covering` give. Throws, naming it, on a target
   * that names nothing drawn, or before the scene is built.
   */
  covering(target: TargetItem | TargetItem[], options?: CoveringOptions): Record<string, unknown>;
  /**
   * The key Python's `legend=` asks for (`viewer/legend/legend.ts`): its size, where every entry, swatch, bar and
   * tick stands in CSS pixels of the key, and what it left out with why; `"painted"` as for `arrows`. Null when the
   * scene asks for no key, or, painted, before a picture of it was saved.
   */
  legend(which?: "live" | "painted"): unknown;
  /**
   * How far each cavity marker stands from where its document puts it, by label.
   *
   * Zero everywhere except part way through a step between two members, where a
   * cavity the two agree is the same void slides in from where it was. Beside
   * `points` and for the same reason: there is nothing on the page to read it
   * off.
   */
  markers(): Record<string, [number, number, number]>;
  /**
   * How many atoms are fading in and out (a quarter of a second after the drawn
   * set changed; both 0 at rest), how far in the moving box's surroundings are
   * (0 at rest, 1 while it moves), and how many atoms they hold.
   */
  fading(): { arriving: number; leaving: number; around: number; aroundAtoms: number; aroundInFront: number; looks: ({ kind: string } & GroupLooks)[] };
  /**
   * The margin of one guest's pose on the frame on screen: its tightest pair's
   * separation less that pair's collision diameter, in angstroms, or null when
   * it has no framework to meet. Beside `markers` for the same reason: the page
   * no longer prints it.
   */
  clearance(label: string): number | null;
  /**
   * What a fetched sequence holds: the bytes of frames kept, and whether a
   * frame is as exact as the stream will make it. Null for frames in the page.
   */
  /**
   * When this page reached each point of its startup, in milliseconds from its
   * opening: one row for a lone viewer, one a pane for a split page, whose
   * shell answers it. A mark not yet reached is null.
   */
  timeline(): TimelineRow[];
  frameStream(): {
    held: number;
    /** What `held` may reach now (`state/stream.ts`). */
    budget: number;
    count: number;
    version(index: number): number;
    /** One frame's coordinates as the stream has them now, `[x, y, z]` a site. */
    coordinates(index: number): [number, number, number][];
    /** Whether all of the frame the picture draws has arrived. */
    exact(index: number): boolean;
    /** The frames exact now, as `[first, last]` runs: what the rail shows buffered. */
    buffered: [number, number][];
    /** Bytes of every piece that has arrived. */
    received: number;
    /** Pieces asked for and not yet arrived, and pieces yet to be asked for. */
    requests: { inFlight: number; queued: number };
    /** The background fill into the browser's store, and the groups drawn in detail now (all of them: `groups`). */
    fill: FillReport;
    detailGroups: number;
    groups: number;
    /** Bytes a second from the kernel over the last few seconds. */
    downloadRate: number;
  } | null;
  /** What playback did, when a test set `window.__CAVITAS_PROBE__` before the page loaded (`lib/probe.ts`); else null. */
  probe(): Probe | null;
  /** The probe's playback summed since `from` ms (`lib/probe.ts` `playbackReport`). */
  playbackReport(from?: number): ReturnType<typeof playbackReport>;
}

const QUIET_FRAMES = 4;
const QUIET_MS = 200;
const SETTLE_LATEST_MS = 10_000;

function settled(runtime: Runtime): Promise<void> {
  return new Promise((done) => {
    const started = performance.now();
    let lastDraw = started;
    let quiet = 0;
    let watched: unknown = null;
    let unwatch = () => {};
    const tick = () => {
      const handle = currentViewerHandle(runtime);
      const viewer = handle?.viewer;
      if (viewer && viewer !== watched) {
        unwatch();
        watched = viewer;
        unwatch = viewer.beforeDraw(() => {
          lastDraw = performance.now();
          quiet = 0;
        });
      }
      const now = performance.now();
      const resting = Boolean(handle?.cameraReady() && viewer?.drawnWhole && !viewer.lost) && !usePlayback.of(runtime).getState().preview
        && now - lastDraw >= QUIET_MS;
      quiet = resting ? quiet + 1 : 0;
      if (quiet >= QUIET_FRAMES || now - started >= SETTLE_LATEST_MS) {
        unwatch();
        done();
        return;
      }
      requestAnimationFrame(tick);
    };
    void (currentViewerHandle(runtime)?.viewer.compiled() ?? Promise.resolve()).then(() => requestAnimationFrame(tick));
  });
}

/** One scene's handle, for `window.cavitas` or, in a split, one of its panes. */
function markPlanOf(runtime: Runtime, which: "live" | "painted"): MarkPlan {
  const handle = currentViewerHandle(runtime);
  return (which === "painted" ? handle?.paintedMarks() : handle?.marks()) ?? EMPTY_PLAN;
}

export function automationFor(runtime: Runtime): Automation {
  return {
    get frames() {
      return sceneFrames(runtime)?.count ?? 0;
    },
    get members() {
      return selectionOf(runtime)?.items.length ?? 0;
    },
    // Through the playhead's owner: in a pane of a split that is the page, so
    // a script moves every pane, as a hand would.
    setFrame: (index) => playheadOf(runtime).step(index),
    // The same path the clock draws, not a second one: a recorder that parked
    // the picture on the chord while playback ran the curve would be writing
    // frames the page never shows. `glide` refuses every case it does not fit
    // and the chord is what those fall back to, which is also what the clock
    // does.
    setPhase: (from, to, phase) => {
      const playback = currentPlayback(runtime);
      return playback ? drawBetween(playback, from, to, phase, runtime) : false;
    },
    setMember: (index) => useSelection.of(runtime).getState().setCursor(index),
    setPanel: (open, place) => {
      const scene = useScene.of(runtime).getState();
      if (place !== undefined) {
        const places = [...PANEL_PLACES, ...useFeatures.of(runtime).getState().features.filter(({ tile }) => !tile).map(placeOf), ...(useLayerList.of(runtime).getState().layers.length ? ["layers" as const] : [])];
        if (!places.includes(place)) throw new Error(`setPanel: ${JSON.stringify(place)} is not a place of the panel; use one of ${places.join(", ")}`);
        scene.setTab(place);
      }
      scene.patch({ panelOpen: open });
    },
    settings: () => useScene.of(runtime).getState().settings,
    setSettings: (patch) => {
      const own: Record<string, unknown> = {}, contributed: [ContributedSetting, unknown][] = [];
      for (const [name, value] of Object.entries(patch)) {
        const setting = name in SettingsSchema.shape ? null : contributedNamed(runtime, name);
        if (setting === undefined) {
          const features = [...useContributed.of(runtime).getState().settings.values()].map(({ python }) => python);
          throw new Error(`setSettings: there is no setting ${JSON.stringify(name)}; settings() has the viewer's${features.length ? `, and the features' are ${features.join(", ")}` : ""}`);
        }
        const refused = setting && propertyRefusal(setting.property, value);
        if (refused) throw new Error(`setSettings: ${name} takes ${refused}, not ${JSON.stringify(value)}`);
        if (setting) contributed.push([setting, value]);
        else own[name] = value;
      }
      useScene.of(runtime).getState().patch(own);
      for (const [{ key }, value] of contributed) writeContributed(runtime, key, value);
    },
    camera: () => currentViewerHandle(runtime)?.camera() ?? null,
    setCamera: (camera) => (currentViewerHandle(runtime)?.setCamera ?? useCamera.of(runtime).getState().ask)(camera),
    setList: (open) => useSelection.of(runtime).getState().setOpen(open),
    setBoxPage: (open) => (open ? useScene.of(runtime).getState().openBox() : useScene.of(runtime).getState().leaveBox()),
    setCutPage: (open) => (open ? useScene.of(runtime).getState().openCut() : useScene.of(runtime).getState().leaveCut()),
    cutPlane: () => {
      const { document, settings } = useScene.of(runtime).getState();
      const plane = planeOf(document.lattice, settings, drawnCells(document.lattice, settings.repeat, settings.periodicOpacity));
      return plane ? { normal: plane.normal, point: plane.point } : null;
    },
    setChrome: (visible) => {
      useScene.of(runtime).getState().patch({ panelOpen: visible, showPanelToggle: visible, showChrome: visible });
      useSelection.of(runtime).getState().setOpen(visible && (selectionOf(runtime)?.items.length ?? 0) > 1);
      // Framed again for a canvas with no panel beside it, and the camera the
      // scene asked for put back on that new framing: a still keeps its zoom
      // and offset rather than the fit's. Two frames on, once the panel has
      // actually left the page: fitted at once, the band it measures still has
      // the panel in it and the structure lands left of centre.
      requestAnimationFrame(() => requestAnimationFrame(() => currentViewerHandle(runtime)?.fit(false, true)));
    },
    caption: (index) => sceneFrames(runtime)?.labels[index] ?? "",
    capture: async (options = {}) => {
      const handle = currentViewerHandle(runtime);
      if (!handle) return "";
      const { imageScale, imageTransparent, imageCrop, imageMargin, background } = useScene.of(runtime).getState().settings;
      return handle.screenshot({
        scale: options.scale ?? imageScale,
        transparent: options.transparent ?? imageTransparent,
        crop: options.crop ?? imageCrop,
        margin: options.margin ?? imageMargin,
        room: options.room,
        density: options.density,
        fill: options.fill,
        tileSize: options.tileSize,
        part: options.part,
        background,
      });
    },
    settled: () => settled(runtime),
    opening: () => ({ ...openingTimes(useScene.of(runtime).getState().document) }),
    ready: async () => {
      const frame = () => new Promise((done) => requestAnimationFrame(done));
      // A browser's first context can be taken away as its GPU process starts (a card it cannot drive), and
      // comes back blank: a still taken before then is empty.
      const live = (): boolean => Boolean(currentViewerHandle(runtime)?.cameraReady() && !currentViewerHandle(runtime)!.viewer.lost);
      while (!live()) await frame();
      await currentViewerHandle(runtime)!.viewer.compiled();
      await window.document.fonts?.ready;
      await pageFeaturesStarted();
    },
    renderer: () => currentViewerHandle(runtime)?.viewer ?? null,
    primitives: chosenPrimitives,
    renderedBy: () => ({ ...drawnBy(), ...pointsReport() }),
    loseWebGpu,
    webGpuPicture: captureWebGpu,
    webGpuTime: timeWebGpu,
    webGpuBytes,
    testDevice,
    points: () => (currentViewerHandle(runtime)?.drawnPoints() ?? []) as [number, number, number][],
    hit: (x, y) => hitAt(runtime, x, y),
    outlineFragments: () => currentViewerHandle(runtime)?.outlineFragments() ?? [],
    cellBox: () => {
      const handle = currentViewerHandle(runtime);
      return handle?.cameraReady() ? handle.cellBox() : null;
    },
    setMarks: (marks) => currentViewerHandle(runtime)?.setMarks(marks),
    gpu: () => {
      // The canvas that already holds the context: a pane's own canvas has none, and asking it would make one.
      // A viewer WebGPU draws holds no context at all.
      const card = webGpuCard();
      if (card) return card;
      const canvas = window.document.querySelector<HTMLCanvasElement>("canvas.shell-canvas") ?? currentViewerHandle(runtime)?.viewer.pixels;
      const gl = canvas?.getContext("webgl2");
      const named = gl?.getExtension("WEBGL_debug_renderer_info");
      return gl ? String(gl.getParameter(named ? named.UNMASKED_RENDERER_WEBGL : gl.RENDERER)) : "";
    },
    arrows: (which = "live") => {
      const plan = markPlanOf(runtime, which);
      return { marks: plan.marks.map(({ spec: _spec, ...mark }) => mark), omitted: plan.omitted, ...(plan.legend ? { legend: plan.legend } : {}) };
    },
    text: (which = "live") => {
      const plan = markPlanOf(runtime, which);
      return { labels: plan.labels.map(({ spec: _spec, ...label }) => label), omitted: plan.unlabelled };
    },
    atomText: (which = "live") => {
      const plan = markPlanOf(runtime, which);
      return { texts: plan.atomText.map(({ runs: _runs, ...mark }) => mark), omitted: plan.unprinted };
    },
    cavityText: (which = "live") => {
      const plan = markPlanOf(runtime, which);
      const beside = plan.markLabels.map(({ spec, box, leader, place, crowded }) => ({
        label: spec.mark!.label,
        text: spec.text,
        at: [box.left + box.width / 2, box.top + box.height / 2],
        size: spec.size,
        color: spec.color,
        copy: spec.mark!.copy,
        box,
        leader,
        place,
        crowded,
      }));
      const centred = plan.markText.map(({ runs: _runs, nudged, ...mark }) => ({ ...mark, place: nudged ? "nudged" : "centre" }));
      return { texts: [...centred, ...beside], omitted: plan.marksUnprinted };
    },
    shownText: () => (currentViewerHandle(runtime)?.shownText() ?? []).map(({ runs: _runs, ...text }) => text),
    covering: (target, options) => {
      const handle = currentViewerHandle(runtime);
      if (!handle?.cameraReady()) throw new Error("the scene is not built and framed yet; wait for window.cavitas.ready()");
      return handle.covering(target, options);
    },
    legend: (which = "live") => currentViewerHandle(runtime)?.legend(which) ?? null,
    fading: () => currentViewerHandle(runtime)?.fading() ?? { arriving: 0, leaving: 0, around: 0, aroundAtoms: 0, aroundInFront: 0, looks: [] },
    markers: () =>
      (currentViewerHandle(runtime)?.drawnShifts() ?? {}) as Record<string, [number, number, number]>,
    timeline: () => [timelineRow(null, useScene.of(runtime).getState().title || "viewer", marksTaken())],
    frameStream: () => {
      const stream = sceneFrames(runtime)?.stream;
      if (!stream) return null;
      return {
        held: stream.held,
        budget: stream.budget,
        count: stream.count,
        version: (index) => stream.version(index),
        exact: (index) => stream.exact(index),
        buffered: stream.buffered.map(([first, last]) => [first, last]),
        received: stream.received,
        requests: stream.requests,
        fill: { ...stream.fill },
        detailGroups: stream.detailGroups,
        groups: stream.groups,
        downloadRate: stream.downloadRate(),
        coordinates: (index) => {
          const flat = stream.frame(index);
          return Array.from({ length: stream.sites }, (_, site) =>
            [flat[site * 3], flat[site * 3 + 1], flat[site * 3 + 2]] as [number, number, number]);
        },
      };
    },
    probe: () => probe,
    playbackReport: (from) => playbackReport(from),
    clearance: (label) => {
      const { document, poses } = useScene.of(runtime).getState();
      const pose = poses[label];
      if (!pose) return null;
      const index = usePlayback.of(runtime).getState().index;
      const frame = document.frames ? { index, held: frameArrival(index, undefined, runtime) } : undefined;
      return poseContact(document, label, pose, poses, frame)?.margin ?? null;
    },
  };
}

export function installAutomation(runtime: Runtime = onlyRuntime()): Automation {
  const handle = automationFor(runtime);
  // Asking for anything by name is asking for the viewer: it starts, if it
  // was still waiting to be seen (see `lib/wake.ts`).
  const exposed = new Proxy(handle, {
    get(target, key, receiver) {
      startNow();
      return Reflect.get(target, key, receiver);
    },
  });
  if (!inPane(runtime)) whenComplete(() => printTimeline(handle.timeline()));
  return exposed;
}
import { openingTimes } from "./open-timing";
