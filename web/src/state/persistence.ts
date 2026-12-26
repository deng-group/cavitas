import { isLinkedView } from "../link/protocol";
import { inPane } from "../shell/protocol";
import { useCamera } from "./camera";
import {
  remember,
  rememberShared,
  whenMemoryArrives,
  whenSharedChanges,
  type SharedListener,
  type SceneSnapshot,
} from "./memory";
import { forcedChange, touched } from "../settings/remember";
import { adoptMemory, adoptShared, sceneKeyOf, useScene } from "./store";
import { drawnByFeature } from "../lib/feature-id";
import { savedLayers } from "./layers";
import { onlyRuntime, type Runtime } from "./runtime";

/**
 * Keep the record up to date with what is on screen, and the screen with it.
 *
 * Two stores are watched rather than one, because the camera has a store of its
 * own: it changes on every frame of a drag and would otherwise re-render the
 * whole panel sixty times a second. They write through the same merge, so
 * neither has to know what the other last said, and the write itself is
 * coalesced downstream — a drag of either kind costs a handful of writes rather
 * than one per frame. See `state/storage.ts`.
 *
 * What is written goes to one of two scopes and never to both: how the panel is
 * set up is the person's, and what has been done to a structure is the
 * structure's. See `state/memory.ts` for why that line is where it is.
 *
 * The traffic runs both ways. A viewer is not the only viewer — a notebook
 * holds one per cell — so a setting changed here is sent to the others as it is
 * changed, and one changed there arrives here the same way.
 */

/** The most bytes of arrays a layer may hold and still be remembered: the browser's store is a few megabytes for every structure. */
const REMEMBERED_BYTES = 1 << 20;

/** What this structure alone is remembered as. */
function sceneSnapshot(runtime: Runtime = onlyRuntime()): Partial<SceneSnapshot> {
  const state = useScene.of(runtime).getState();
  return {
    // A feature draws its own again as it starts, so what stands is always what it knows of.
    layers: state.document.layers && savedLayers(runtime, REMEMBERED_BYTES, (id) => !drawnByFeature(id)),
    featureSettings: state.document.featureSettings,
    overrides: state.cavityOverrides,
    poses: state.poses,
    framePoses: state.framePoses,
    title: state.title,
    fileName: state.fileName,
    periodic: { showPeriodicContext: state.settings.showPeriodicContext, periodicContext: state.settings.periodicContext, boundaryPadding: state.settings.boundaryPadding },
  };
}

/**
 * Start remembering. Safe to call once, at start-up.
 *
 * A linked view remembers nothing and is told nothing. It is not a second
 * viewer: it is one cell's scene put on a bigger screen, and its truth is the
 * frame that opened it, reached over the link rather than through the device.
 *
 * Letting it join was what closed the loop somebody actually saw. Every popup
 * is served from one address, so they share a `localStorage` the notebook's
 * frames cannot see. A setting relayed to a sibling cell reached that cell's
 * popup, whose own copy of this module had no idea the value had arrived from
 * anywhere and filed it as a hand movement; that write reached every other
 * popup, each of which published it back to the frame that opened it, which
 * filed it as a hand movement in turn and relayed it to every cell. Round it
 * went, and because each leg ran on a different timer -- sixty milliseconds,
 * a hundred, three hundred -- a value overtaken on one leg re-entered on
 * another as news, and two settings chased each other.
 *
 * So: one participant per scene in the device's memory, and it is the source.
 * A slider moved in the popup still reaches the device, by travelling back over
 * the link to that source, which is a hand movement there and is published from
 * there. One direction, one writer, no ring.
 */
export function installMemory(runtime: Runtime = onlyRuntime()): void {
  if (isLinkedView()) return;

  let known = useScene.of(runtime).getState().settings;
  let adopting = false;
  let listener: SharedListener | undefined = undefined;

  useScene.of(runtime).subscribe((state, previous) => {
    if (adopting || state === previous || !state.settings.rememberSettings) return;
    const settings = touched(known, state.settings);
    const forced = forcedChange(known, state.settings);
    known = state.settings;
    if (Object.keys(settings).length || forced || state.tab !== previous.tab || state.folds !== previous.folds) {
      rememberShared({ settings, place: state.tab, folds: state.folds, ...forced }, listener);
    }
    remember(sceneKeyOf(runtime), sceneSnapshot(runtime));
  });

  useCamera.of(runtime).subscribe((state) => {
    // Before the scene is framed the camera numbers mean nothing, and on the
    // way out the store is emptied back to its home frame. Writing either would
    // replace a remembered view with a placeholder. A pane's camera is the
    // page's, so it is not this scene's to remember either.
    if (!state.ready || inPane(runtime) || !useScene.of(runtime).getState().settings.rememberSettings) return;
    remember(sceneKeyOf(runtime), { camera: state.frame });
  });

  // A sandboxed frame's memory arrives late, and what it brings back is not a
  // preference anyone just expressed: `known` moves with it so the restore is
  // not mistaken for a hand on the controls.
  whenMemoryArrives(sceneKeyOf(runtime), (late) => {
    adopting = true;
    adoptMemory(late, runtime);
    adopting = false;
    known = useScene.of(runtime).getState().settings;
  });

  // The same guard, for the same reason: a slider dragged in the viewer two
  // cells up is not this panel reporting a change of its own, and echoing it
  // back would have the two writing over each other for as long as the drag
  // lasted.
  //
  // A viewer told not to share takes one thing from the others: the switch
  // that said so. It is a decision about the device rather than about one
  // window, so turning sharing back on anywhere has to reach the windows that
  // stopped listening — otherwise the only way back is a reload — and a window
  // switched back on joins the others as they stand.
  const opened = Date.now();
  listener = whenSharedChanges((arriving) => {
    // A link made before this viewer opened is not this viewer's: it stays as Python named it (user, 2026-10-29).
    const shared = arriving.settings.syncSettings === "all" && (arriving.linkedAt ?? 0) <= opened
      ? { ...arriving, settings: { ...arriving.settings, syncSettings: useScene.of(runtime).getState().settings.syncSettings }, forced: undefined }
      : arriving;
    const sharing = useScene.of(runtime).getState().settings.syncSettings !== "off";
    const asked = shared.settings.syncSettings;
    if (!sharing && (asked === undefined || asked === "off")) return;
    adopting = true;
    if (!sharing) useScene.of(runtime).getState().patch({ syncSettings: asked });
    adoptShared(shared, runtime);
    adopting = false;
    known = useScene.of(runtime).getState().settings;
  });
}
