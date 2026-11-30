import { onDispose, type Runtime } from "../state/runtime";
import { usePlayback } from "../state/playback";
import { useScene } from "../state/store";
import { frameCount, frameIndex } from "../state/frame-list";
import { currentViewerHandle } from "../viewer/handle";
import { lookAlongDirection } from "../viewer/camera";
import { axesBasis } from "../viewer/axes-layout";
import { installGroupPane } from "../shell/pane";
import { clockTime, readMotion } from "../shell/clock";
import { paneBootstrap, type ToPane, type ToShell } from "../shell/protocol";
import { joinGroup, type GroupSession } from "./group";
import { markLinkGroup } from "./in-group";

/**
 * A viewer page in a link group (`spec/split/link-groups.md`): one pane of a split whose shell is the group.
 *
 * The pane half is a split pane's own (`shell/pane.ts`): it reports each view a hand makes, takes the link's view on
 * the channels it carries, and draws where the playhead's motion stands on its own frames, holding its last past its
 * end. In place of the shell, the group (`link/group.ts`) holds the motion and the last view and says them on the
 * group's line. The page keeps its own controls: a hand on its play button, rail or keys moves the group's playhead.
 */

/** After a look the control page asked for, the camera this page settles on is its own, not news to the group. */
const LOOK_QUIET = 600;

/** Join the link group the scene names, if it names one. */
export function installLinkGroup(runtime: Runtime): void {
  const group = useScene.of(runtime).getState().document?.linkGroup;
  if (!group || typeof group.name !== "string" || paneBootstrap(runtime)) return;
  markLinkGroup(runtime);
  const playback = usePlayback.of(runtime);
  const autoplay = playback.getState().playing;
  let session: GroupSession | null = null;
  let quietUntil = 0;

  const say = (message: ToShell): void => {
    if (message.kind === "ready") {
      if (session) return;
      const { fps, mode } = playback.getState();
      session = joinGroup(group, { count: frameCount(runtime), at: frameIndex(runtime), fps, mode }, {
        motion: (motion) => tell({ kind: "motion", motion }),
        view: (view, channels) => tell({ kind: "view", view, channels }),
        look: (at) => look(at),
      });
      session.opening(message.view);
      if (autoplay) window.setTimeout(() => { if (session?.store.getState().motion.kind === "still") session.hand.play(true); }, 300);
      return;
    }
    if (!session) return;
    if (message.kind === "view") {
      if (performance.now() >= quietUntil) session.view(message.view);
    } else if (message.kind === "play") session.hand.play(message.playing);
    else if (message.kind === "step") session.hand.step(message.at);
    else if (message.kind === "seek") {
      if (message.phase === "release") session.hand.release();
      else session.hand.to(message.at);
    }
  };
  const tell = installGroupPane(runtime, say) as (message: ToPane) => void;

  function look(at: "home" | "a" | "b" | "c"): void {
    const handle = currentViewerHandle(runtime);
    const lattice = useScene.of(runtime).getState().document?.lattice;
    if (!handle) return;
    quietUntil = performance.now() + LOOK_QUIET;
    if (at === "home" || !lattice) handle.resetCamera();
    else lookAlongDirection(handle.viewer, axesBasis(lattice, { ...useScene.of(runtime).getState().settings.axes, labels: "abc" }).directions["abc".indexOf(at)]);
  }

  // What the page's own controls write straight into its playback (a key, the rate, the mode) moves the group too;
  // what the group's motion writes there matches the motion and is not news.
  onDispose(runtime, playback.subscribe((state, previous) => {
    if (!session) return;
    const place = readMotion(session.store.getState().motion, clockTime());
    const moving = Boolean(place.play?.playing);
    if (state.fps !== previous.fps || state.mode !== previous.mode) session.hand.retime(state.fps, state.mode);
    else if (state.playing !== previous.playing && state.playing !== moving) session.hand.play(state.playing);
    // A page shorter than the playhead holds its last frame, which is where the motion put it, not a step.
    else if (!state.playing && !moving && state.index !== previous.index && state.index !== Math.min(Math.round(place.at), frameCount(runtime) - 1)) session.hand.step(state.index);
  }));
  const leave = () => session?.close();
  window.addEventListener("pagehide", leave);
  onDispose(runtime, () => {
    window.removeEventListener("pagehide", leave);
    leave();
  });
}
