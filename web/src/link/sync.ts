import { onlyRuntime, paneSlot, type Runtime } from "../state/runtime";
import { useCamera } from "../state/camera";
import { showMember } from "../state/member";
import { hasSelection, selectionOf, useSelection } from "../state/selection";
import { useScene } from "../state/store";
import { currentViewerHandle, subscribeViewerHandle } from "../viewer/handle";
import type { Vec3 } from "../types";
import type { LinkChannel } from "./channel";
import { httpChannel } from "./http-channel";
import { windowChannel } from "./window-channel";
import { paneBootstrap } from "../shell/protocol";
import { paneLinkChannel } from "../shell/pane";
import { notePeerGone, notePeerHeard } from "./status";
import {
  isLinkedView,
  linkBootstrap,
  viewerOpening,
  type LinkedCamera,
  type LinkedSceneState,
  type LinkedSelectionState,
  type LinkedViewerState,
  type LinkMessage,
} from "./protocol";
import type { SceneDocument } from "../types";
import { encodeDocument } from "../document/codec";

/**
 * Keeping two copies of this viewer in step, over whichever transport there is.
 *
 * The opening state is embedded before React starts, so a linked view's first
 * drawn frame already has the source camera rather than snapping to it a moment
 * later. From then on, scene edits and camera motion share one channel in both
 * directions, coalesced per animation frame here and again by the transport.
 *
 * Carrying the link is kept off the path that draws. Readings go out on a timer
 * of their own rather than inside an animation frame, so serialising a scene
 * never competes with the frame budget of the gesture that changed it, and
 * readings coming in are collected and applied once per frame rather than once
 * per message, so a burst costs one render instead of ten.
 *
 * `applying` and `MOVED_ANGLE` are together the whole of the loop prevention. A
 * message arriving writes the store, the store notifies this module, and without
 * the flag the write would be sent straight back to the peer that caused it.
 * The flag alone is not enough, because the viewport answers a while later and
 * on its own terms; `MOVED_ANGLE` is what stops that answer.
 */

/**
 * The shortest gap between two outgoing readings, in milliseconds.
 *
 * Sixteen a second is more than a mirror can be seen to need and far less than a
 * gesture produces. What matters more than the number is where it is measured:
 * on a timer, so that the work of describing the scene happens between frames
 * rather than inside one.
 */
const PUBLISH_INTERVAL = 60;

/**
 * How far the camera must turn before the turn is worth reporting.
 *
 * A reading applied here does not come back out of the viewport unchanged. The
 * viewport is told angles, reports what its own matrices made of them, and that
 * differs in the last few digits. Sent back, the difference is applied at the
 * far end, re-derived again, and returned — and the two copies chase each other
 * for as long as both are open. The drift is far too small to see and quite
 * large enough to keep the wire, the kernel and two renderers busy indefinitely.
 *
 * A twentieth of a degree is the threshold below which a change is that
 * arithmetic rather than somebody's hand. A drag crosses it within a frame or
 * two, so nothing anybody does is lost; a movement simply waits until it is one.
 */
const MOVED_ANGLE = 0.05;

function linkSession(runtime: Runtime) {
  let channel: LinkChannel | null = null;
  /** Whether the camera's turn is this link's to carry; a pane's is the page's. */
  let cameraTravels = true;
  let applying = false;
  let pendingAngles: Vec3 | null = null;
  let publishTimer = 0;
  let scenePending = false;
  let cameraPending = false;
  let lastSceneSent = "";
  let lastCameraSent: LinkedCamera | null = null;
  let arrivedPanel: Panel | null = null;
  let arrivedCamera: LinkedCamera | null = null;
  let arrivedDocument: Searched | null = null;
  let applyFrame = 0;
  let lastPublished = 0;
  /**
   * Whether this is a linked window still waiting for the source's first reading.
   *
   * The page it was opened with carries the reading Python last recorded, which
   * can be older than what the source is showing now. Until the source's answer
   * to `ready` has arrived, anything this window published would be that older
   * reading with a small change of its own on top, and the source would take it:
   * a tab it had already left, put back. So it says nothing until it has heard.
   */
  let awaitingSource = false;

  function sceneState(): LinkedSceneState {
    const state = useScene.of(runtime).getState();
    return {
      settings: state.settings,
      cavityOverrides: state.cavityOverrides,
      poses: state.poses,
      framePoses: state.framePoses,
      fileName: state.fileName,
      title: state.title,
      tab: state.tab,
      folds: state.folds,
    };
  }

  /**
   * The list this page is showing, or nothing at all on a page with no set.
   *
   * The strip is a second store for the reason the camera is one — stepping a
   * list should not re-render every control in the panel — so the reading is two
   * objects rather than one. They travel together because they are read together:
   * the scene describes the member the cursor names.
   */
  function selectionState(): LinkedSelectionState | undefined {
    if (!hasSelection(runtime)) return undefined;
    const { cursor, open, width } = useSelection.of(runtime).getState();
    return { cursor, open, width };
  }

  /** Everything that changes at a person's pace, as one thing to compare. */
  interface Panel {
    scene: LinkedSceneState;
    selection?: LinkedSelectionState;
  }

  /** A scene a search replaced, and the member of a set it is, if it is one. */
  interface Searched {
    document: SceneDocument;
    index?: number;
  }

  function panelState(): Panel {
    return { scene: sceneState(), selection: selectionState() };
  }

  /** The turn this copy is looking from, which is all of the camera that travels. */
  function cameraState(): LinkedCamera {
    return { angles: useCamera.of(runtime).getState().frame.angles };
  }

  function viewerState(): LinkedViewerState {
    return { ...panelState(), camera: cameraState() };
  }

  /** Whether the camera has turned further than :data:`MOVED_ANGLE` since `from`. */
  function moved(from: LinkedCamera | null, to: LinkedCamera): boolean {
    if (!from) return true;
    return [0, 1, 2].some((axis) => Math.abs(to.angles[axis] - from.angles[axis]) > MOVED_ANGLE);
  }

  /** The transport in use, for the button that decides whether to open another. */
  function currentChannel(): LinkChannel | null {
    return channel;
  }

  /** Take a freshly opened link, replacing whatever was there. */
  function attachChannel(next: LinkChannel | null): void {
    if (channel && channel !== next) channel.close();
    channel = next;
    if (next) publishAll();
  }

  /**
   * Tell the other copy that a search has replaced the scene.
   *
   * The only structure this link ever carries, and it travels at the pace
   * somebody presses a button rather than at the pace of a drag, so it is sent as
   * it happens instead of joining the coalesced readings. The reading that follows
   * it describes this document — a swap clears the poses and the marker
   * overrides — which is why the document goes first and is applied first.
   */
  function publishDocument(document: SceneDocument, index?: number): void {
    if (!channel?.alive()) return;
    const sent = encodeDocument(document);
    channel.send(index === undefined ? { kind: "document", document: sent } : { kind: "document", document: sent, index });
  }

  /** Send the whole reading, as a peer that has just arrived needs. */
  function publishAll(): void {
    if (!channel?.alive()) return;
    scenePending = false;
    cameraPending = false;
    const state = viewerState();
    lastSceneSent = JSON.stringify({ scene: state.scene, selection: state.selection });
    lastCameraSent = state.camera;
    channel.send({ kind: "state", state });
  }

  function schedulePublish(kind: "scene" | "camera"): void {
    if (applying || !channel || awaitingSource) return;
    if (kind === "camera" && !cameraTravels) return;
    if (kind === "scene") scenePending = true;
    else cameraPending = true;
    if (publishTimer) return;
    // A timer rather than an animation frame: this reads the whole scene and turns
    // it into a string, and the frame it would otherwise run in is the one drawing
    // the gesture that caused it. Zero when the link has been quiet, so a single
    // action — hiding a cavity, typing an angle — is not made to wait out an
    // interval that exists to smooth a gesture nobody is making.
    const waited = Date.now() - lastPublished;
    publishTimer = window.setTimeout(publishPending, Math.max(0, PUBLISH_INTERVAL - waited));
  }

  function publishPending(): void {
    publishTimer = 0;
    lastPublished = Date.now();
    if (!channel?.alive()) return;
    if (scenePending) {
      scenePending = false;
      const panel = panelState();
      const encoded = JSON.stringify(panel);
      if (encoded !== lastSceneSent) {
        lastSceneSent = encoded;
        channel.send({ kind: "scene", ...panel });
      }
    }
    if (cameraPending) {
      cameraPending = false;
      const camera = cameraState();
      if (moved(lastCameraSent, camera)) {
        lastCameraSent = camera;
        channel.send({ kind: "camera", camera });
      }
    }
  }

  /**
   * Write an arriving reading into both panel stores, without echoing it back.
   *
   * The list is written first and the scene last, because between them sits a
   * document swap: a cursor that has moved puts another structure on screen, and
   * a swap clears everything filed under a label — the poses, the marker
   * overrides, the open cavities. Those are exactly what the rest of this
   * reading carries, and they describe the member the cursor names, so they go on
   * after the swap rather than under it. `showMember` is what makes that possible
   * here rather than a render later; see `state/member.ts`.
   *
   * A member this copy was not handed is fetched, and that lands whenever the
   * session answers. Until it does the reading describes a structure that is not
   * yet on screen: the guests it names are not in the document, and nothing is
   * drawn for them. The row says it is opening, which is the honest report.
   */
  function applyScene(scene: LinkedSceneState, selection?: LinkedSelectionState): void {
    if (!scene) return;
    applying = true;
    lastSceneSent = JSON.stringify({ scene, selection });
    if (selection && hasSelection(runtime)) {
      useSelection.of(runtime).setState(selection);
      showMember(selection.cursor, runtime);
    }
    // Merged rather than assigned. A reading names what the sender had; a reading
    // that named only what changed would, assigned, silently return every key it
    // left out to whatever this copy opened with. The two are the same thing while
    // a reading carries the whole panel, and the merge is what makes it safe for
    // one to carry less.
    useScene.of(runtime).setState((state) => ({ ...scene, settings: { ...state.settings, ...scene.settings } }));
    applying = false;
  }

  /**
   * Put an arriving searched scene on screen, or file it against its member.
   *
   * A set is stepped independently in each copy, so a document for the member this
   * copy is not on is kept rather than drawn: the cursor that arrives with the
   * next reading is what puts it on screen, through the same `showMember` a click
   * goes through. A single scene has no member to be about and is simply swapped.
   */
  function applyDocument(searched: Searched): void {
    applying = true;
    const { document, index } = searched;
    const members = selectionOf(runtime);
    if (members && index !== undefined) {
      members.documents[index] = document;
      if (useSelection.of(runtime).getState().cursor === index) useScene.of(runtime).getState().setDocument(document);
    } else {
      useScene.of(runtime).getState().setDocument(document);
    }
    applying = false;
  }

  /**
   * Turn this copy to the angles the other one is looking from, and nothing else.
   *
   * The offset and the zoom are left exactly as this window had them, because
   * they are measured from this window's own framing; see `LinkedCamera`. So the
   * turn is written into the store beside them rather than over them, and it is
   * the store's own offset and zoom that go back to the viewport with it.
   */
  function applyCamera(camera: LinkedCamera): void {
    if (!camera?.angles) return;
    pendingAngles = camera.angles;
    applying = true;
    lastCameraSent = camera;
    useCamera.of(runtime).setState((state) => ({ frame: { ...state.frame, angles: camera.angles }, ready: true }));
    applying = false;
    applyPendingCamera();
  }

  function applyPendingCamera(): void {
    // Asked on every camera reading the viewport reports, which is every frame of
    // every drag whether or not anything is linked. The cheap question first.
    if (!pendingAngles) return;
    const handle = currentViewerHandle(runtime);
    if (!handle || !handle.cameraReady()) return;
    const angles = pendingAngles;
    // Taken before the viewport is touched, not after. `setCamera` makes the
    // viewport report where it ended up, that report arrives through this same
    // store, and this function is subscribed to it — so a reading still sitting
    // here when it does is applied a second time, which reports again, which
    // applies again. Clearing first is what makes the visit terminate.
    pendingAngles = null;
    applying = true;
    handle.setCamera({ angles });
    applying = false;
  }

  /**
   * Draw what has arrived, once, on the next frame.
   *
   * Ten readings can land between two frames — a batch relayed through the kernel
   * is exactly that — and applying each one as it lands asks the viewport to draw
   * ten times for a picture nobody sees nine tenths of. Only the last of each kind
   * is worth anything, so only the last of each kind is kept.
   */
  function scheduleApply(): void {
    if (applyFrame) return;
    applyFrame = window.requestAnimationFrame(() => {
      applyFrame = 0;
      const searched = arrivedDocument;
      const panel = arrivedPanel;
      const camera = arrivedCamera;
      arrivedDocument = null;
      arrivedPanel = null;
      arrivedCamera = null;
      if (searched) applyDocument(searched);
      if (panel) applyScene(panel.scene, panel.selection);
      if (camera) applyCamera(camera);
    });
  }

  /**
   * The far window has gone. Whether that ends the link depends on what carried it.
   *
   * A pop-up opened by this page *is* the peer, and when it closes there is nothing
   * left to talk to. A relayed link is not: the session lives beside the kernel and
   * outlives any number of windows, and a reload is a window leaving and coming
   * back a moment later. Tearing the channel down there would stop this copy
   * listening for the window about to return — which is what made a refresh look
   * like a viewer that had died.
   */
  function peerLeft(): void {
    notePeerGone();
    if (!channel || channel.kind === "window") {
      attachChannel(null);
      return;
    }
    lastSceneSent = "";
    lastCameraSent = null;
  }

  function receive(message: LinkMessage): void {
    if (message.kind !== "closing") notePeerHeard();
    if (message.kind === "ready") publishAll();
    else if (message.kind === "closing") peerLeft();
    else if (message.kind === "state") {
      if (!message.state?.scene || !message.state.camera) return;
      awaitingSource = false;
      arrivedPanel = { scene: message.state.scene, selection: message.state.selection };
      if (cameraTravels) arrivedCamera = message.state.camera;
      scheduleApply();
    } else if (message.kind === "scene") {
      arrivedPanel = { scene: message.scene, selection: message.selection };
      scheduleApply();
    } else if (message.kind === "document") {
      if (!message.document) return;
      arrivedDocument = { document: message.document, index: message.index };
      scheduleApply();
    } else if (message.kind === "camera" && cameraTravels) {
      arrivedCamera = message.camera;
      scheduleApply();
    }
  }

  /**
   * The transport a linked view answers on, decided by how it was opened.
   *
   * A page written into a popup by its opener has that opener and nothing else. A
   * page fetched from a session server has the server's address in its bootstrap
   * and no opener at all, because the window was opened by the notebook host
   * rather than by this application.
   */
  function openingChannel(): LinkChannel | null {
    const bootstrap = linkBootstrap();
    if (!bootstrap) return null;
    if (bootstrap.base) return httpChannel(bootstrap.base, bootstrap.session, "linked", receive);
    if (window.opener) return windowChannel(window.opener as Window, bootstrap.session, receive);
    return null;
  }

  /** Start listening and reporting. Safe to call once, at start-up, either side. */
  function installLinkSync(): void {
    const bootstrap = linkBootstrap();
    const pane = paneBootstrap(runtime);
    // A window's pane is carried by the page's one transport. A stream of its
    // own held one of the six connections a browser allows the session's
    // address, and a window with a few panes took them all: every change it
    // posted, and the next window's page itself, waited behind them.
    const opening = pane ? null : openingChannel();
    if (pane) {
      // A pane's panel is kept alike with the same pane in the page's window,
      // through the page; the pane in the window is the half that listens first.
      channel = paneLinkChannel(receive, runtime);
      awaitingSource = pane.linked === true;
      cameraTravels = false;
    } else if (opening && bootstrap) {
      channel = opening;
      awaitingSource = true;
      const opened = viewerOpening();
      if (opened) {
        lastSceneSent = JSON.stringify({ scene: opened.scene, selection: opened.selection });
        lastCameraSent = opened.camera;
      }
    }

    useScene.of(runtime).subscribe(() => schedulePublish("scene"));
    useSelection.of(runtime).subscribe(() => schedulePublish("scene"));
    useCamera.of(runtime).subscribe(() => schedulePublish("camera"));

    subscribeViewerHandle((handle) => {
      if (handle) applyPendingCamera();
    }, runtime);
    // The handle is exposed before its fit establishes the camera's home. The
    // viewport reports that first framed reading through this store, which is
    // the reliable point at which a pending linked camera can be applied.
    useCamera.of(runtime).subscribe(() => applyPendingCamera());

    // A closing window reports where it ended up before it says goodbye, so the
    // copy that stays behind holds what was on screen rather than what was on
    // screen at the last reading the rate limit let through.
    window.addEventListener("pagehide", () => {
      if (!channel?.alive()) return;
      channel.send({ kind: "state", state: viewerState() });
      channel.close();
    });

    // Saying so is what lets the source send a reading newer than the one written
    // into this page, and what tells it a reopened window is live again.
    if (opening) opening.send({ kind: "ready" });
  }
  return { viewerState, currentChannel, attachChannel, publishDocument, publishAll, installLinkSync, receive };
}

const sessionOf = paneSlot(linkSession);

export function viewerState(runtime: Runtime = onlyRuntime()): LinkedViewerState {
  return sessionOf(runtime).viewerState();
}

export function currentChannel(runtime: Runtime = onlyRuntime()): LinkChannel | null {
  return sessionOf(runtime).currentChannel();
}

export function attachChannel(next: LinkChannel | null, runtime: Runtime = onlyRuntime()): void {
  sessionOf(runtime).attachChannel(next);
}

export function publishDocument(document: SceneDocument, index?: number, runtime: Runtime = onlyRuntime()): void {
  sessionOf(runtime).publishDocument(document, index);
}

export function publishAll(runtime: Runtime = onlyRuntime()): void {
  sessionOf(runtime).publishAll();
}

/** Start listening and reporting. Safe to call once, at start-up, either side. */
export function installLinkSync(runtime: Runtime = onlyRuntime()): void {
  sessionOf(runtime).installLinkSync();
}

/** How a channel built elsewhere — by the button — delivers what it receives. */
export function receiveLinkMessage(message: LinkMessage, runtime: Runtime = onlyRuntime()): void {
  sessionOf(runtime).receive(message);
}
export { isLinkedView };
