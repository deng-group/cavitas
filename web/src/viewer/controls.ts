import type { Vec3 } from "../types";
import type { Viewer } from "./gl/viewer";
import { pickPoint, visibleCenter, POINTER_REACH, TOUCH_REACH } from "./pick";
import { panClick } from "../lib/platform";
import { NOTCH, wheelPixels, wheelReader } from "./wheel";
import { canvasBox, panBy, rollAbout, rotate, toCamera, trackball, translationHolding, zoomAbout } from "./pivot";
import { ZOOM_RATE, MAX_NOTCHES, ControlHandlers, CLICK_SLOP, TOUCH_CLICK_SLOP, CLICK_TIME, Press, Pivot, Contact, Gesture, measure, rollFor } from "./controls-gestures";
export type { BoxDrag, ControlHandlers } from "./controls-gestures";

export function attachControls(
  viewer: Viewer,
  host: HTMLElement,
  handlers: ControlHandlers,
): () => void {
  const canvas = viewer.getCanvas();
  const contacts = new Map<number, Contact>();
  let gesture: Gesture = null;
  const readWheel = wheelReader();
  // A press the Selection tab, or whoever listens for clicks, may read as a click. While it stands the scene
  // does not turn, so a click never moves the picture it is picking from; once
  // the pointer has wandered past the slop it is a drag, and the turn catches up
  // from where the press began.
  let press: Press | null = null;

  // The pointer over the scene with no button down: an outer cell edge under it shows an arrow out of the block, read once a frame.
  let hover: { x: number; y: number } | null = null;
  let hoverFrame = 0;
  let shownCursor = "";
  const showCursor = (cursor: string): void => {
    if (cursor === shownCursor) return;
    shownCursor = cursor;
    host.style.cursor = cursor;
    canvas.style.cursor = cursor;
  };
  const readHover = (): void => {
    hoverFrame = 0;
    if (!hover || contacts.size) return;
    handlers.onHover?.(hover);
    showCursor(handlers.edgeCursor?.(hover.x, hover.y) ?? "");
  };

  // Click or keyboard focus owns scroll; hovering must leave the notebook's focus alone.
  const focusHost = (): void => {
    host.focus({ preventScroll: true });
  };
  const focused = () => (host.getRootNode() as Document | ShadowRoot).activeElement === host;

  // What the wheel has asked for since the last frame was drawn.
  let wheelZoom = 1;
  let wheelPanX = 0;
  let wheelPanY = 0;
  let wheelX = 0;
  let wheelY = 0;
  let fogSteps = 0;

  // Anything inside the host counts, not just the canvas and the host itself:
  // A renderer is free to wrap the canvas, and an event landing on a wrapper used to
  // fall through to the browser, which then took the sideways part of a
  // trackpad gesture for a swipe back through history.
  const onCanvas = (target: EventTarget | null) =>
    target === host || (target instanceof Node && host.contains(target));

  /** Read the fingers currently down as the start of a two-finger gesture. */
  const beginFingers = (): void => {
    const now = measure(contacts.values());
    if (!now) return;
    gesture = {
      kind: "fingers",
      x: now.x,
      y: now.y,
      spread: now.spread,
      angle: now.angle,
      twist: 0,
      rolling: false,
    };
  };

  /**
   * Where a gesture should turn the scene about, given where it started.
   *
   * The middle of what is on the canvas, unless the panel has asked for the
   * drag's own starting point. Turning about the middle leaves the picture
   * framed where it was put, which is what a figure being composed wants and
   * what a drag from empty canvas has always done; turning about what was
   * dragged from holds that atom still and swings everything else around it,
   * which is how one site is looked at from every side. With nothing under the
   * pointer there is nothing to hold, so that reading falls back to the middle
   * rather than to the lattice's own centre, which may be off screen entirely.
   */
  const pivotFor = (x: number, y: number, reach: number): Pivot | null => {
    const points = handlers.points();
    const picked =
      handlers.rotateAbout() === "pointer" ? pickPoint(viewer, canvas, x, y, points, reach) : null;
    const point = picked ?? visibleCenter(viewer, canvas, points);
    return point ? { point, target: toCamera(viewer.getView(), point) } : null;
  };

  const beginTurn = (pointer: number, x: number, y: number, touch: boolean) => {
    gesture = {
      kind: "turn",
      pointer,
      startX: x,
      startY: y,
      view: viewer.getView(),
      pivot: pivotFor(x, y, touch ? TOUCH_REACH : POINTER_REACH),
    };
  };

  /**
   * Start a turn over again from where the scene now stands.
   *
   * A turn reads the whole drag at once, so anything that moves the camera
   * underneath it — a wheel during a drag, a second finger lifting out of a
   * pinch — has to become the new beginning, or the next frame undoes it.
   */
  const rebase = (view: number[]) => {
    if (gesture?.kind !== "turn") return;
    const contact = contacts.get(gesture.pointer);
    gesture.view = view;
    if (contact) {
      gesture.startX = contact.x;
      gesture.startY = contact.y;
    }
    if (gesture.pivot) gesture.pivot.target = toCamera(view, gesture.pivot.point);
  };

  /** Apply what the event asked for, as one write of the camera. */
  function apply(): void {
    if (fogSteps !== 0) {
      handlers.onFogStep(fogSteps);
      fogSteps = 0;
    }

    // A turn is measured from the view it started in; everything else from the
    // view as it stands.
    let view = gesture?.kind === "turn" ? gesture.view : viewer.getView();
    let changed = false;

    if (wheelZoom !== 1) {
      view = zoomAbout(viewer, canvas, view, wheelZoom, wheelX, wheelY);
      wheelZoom = 1;
      changed = true;
    }
    if (wheelPanX !== 0 || wheelPanY !== 0) {
      view = panBy(viewer, canvas, view, wheelPanX, wheelPanY);
      wheelPanX = 0;
      wheelPanY = 0;
      changed = true;
    }
    if (changed) rebase(view);

    if (gesture?.kind === "box") {
      const contact = contacts.get(gesture.pointer);
      if (contact) {
        const per = viewer.perPixel();
        const across: Vec3 = [(contact.x - gesture.startX) * per, -(contact.y - gesture.startY) * per, 0];
        gesture.drag.move(rotate(view.slice(4, 8), across, true), gesture.snap);
      }
    } else if (gesture?.kind === "repeat") {
      const contact = contacts.get(gesture.pointer);
      if (contact) gesture.drag.move(contact.x - gesture.startX, contact.y - gesture.startY);
      showCursor(gesture.drag.cursor());
    } else if (gesture?.kind === "turn" && press?.pointer !== gesture.pointer) {
      const contact = contacts.get(gesture.pointer);
      if (contact) {
        const box = canvasBox(canvas);
        const dx = (contact.x - gesture.startX) / box.width;
        const dy = (contact.y - gesture.startY) / box.height;
        const q = trackball(gesture.view.slice(4, 8), dx, dy);
        const turned = [...gesture.view.slice(0, 4), ...q];
        const held = gesture.pivot
          ? translationHolding(turned, gesture.pivot.point, gesture.pivot.target)
          : turned.slice(0, 3);
        view = [held[0], held[1], held[2], turned[3], q[0], q[1], q[2], q[3]];
        changed = true;
      }
    } else if (gesture?.kind === "pan") {
      const contact = contacts.get(gesture.pointer);
      if (contact && (contact.x !== gesture.x || contact.y !== gesture.y)) {
        view = panBy(viewer, canvas, view, contact.x - gesture.x, contact.y - gesture.y);
        gesture.x = contact.x;
        gesture.y = contact.y;
        changed = true;
      }
    } else if (gesture?.kind === "fingers") {
      const now = measure(contacts.values());
      if (now) {
        // The pinch, the twist and the slide are one gesture and are answered
        // together: the fingers spreading says how much bigger, the line
        // between them turning says how far round, and where their middle went
        // says how far across. Taking them in turn, about the middle they are
        // at now, is what keeps the scene under the fingers making it.
        if (gesture.spread > 0 && now.spread > 0) {
          view = zoomAbout(viewer, canvas, view, now.spread / gesture.spread, now.x, now.y);
        }
        const roll = rollFor(gesture, now, handlers.twist());
        if (roll) view = rollAbout(viewer, canvas, view, roll, now.x, now.y);
        view = panBy(viewer, canvas, view, now.x - gesture.x, now.y - gesture.y);
        gesture.x = now.x;
        gesture.y = now.y;
        gesture.spread = now.spread;
        gesture.angle = now.angle;
        changed = true;
      }
    }

    if (changed) viewer.setView(view);
  }

  const onWheel = (event: WheelEvent) => {
    if (!onCanvas(event.target)) return;
    // A plain scroll in a notebook is the notebook's, as over an embedded map:
    // the event is left to scroll the page and the scene only says how to reach it.
    const action = readWheel(event, handlers.scroll(), focused());
    if (action === "page") {
      handlers.onScrollPassed?.();
      return;
    }
    focusHost();
    event.preventDefault();
    event.stopPropagation();
    press = null;
    const pixels = wheelPixels(event);

    if (action === "fog") {
      // Up towards the camera, down away from it, at one step per notch —
      // which on a trackpad means a fraction of a step per event, and a fog
      // that follows the fingers rather than jumping in tenths.
      fogSteps -= pixels.y / NOTCH;
      apply();
      return;
    }

    if (action === "pan") {
      // Scrolling down moves the page's content up, and the scene is the
      // content: the fingers and the structure travel together.
      wheelPanX -= pixels.x;
      wheelPanY -= pixels.y;
      apply();
      return;
    }
    const notches = Math.max(-MAX_NOTCHES, Math.min(MAX_NOTCHES, pixels.y / NOTCH));
    wheelZoom *= Math.exp(-notches * NOTCH * ZOOM_RATE);
    wheelX = event.clientX;
    wheelY = event.clientY;
    apply();
  };

  const onPointerDown = (event: PointerEvent) => {
    if (!onCanvas(event.target)) return;
    event.preventDefault();
    event.stopPropagation();
    focusHost();
    // A WebGL canvas takes no focus of its own, so a field in the panel keeps
    // it after the pointer has plainly moved on. The camera shortcuts are then
    // swallowed by that field — pressing `i` for an isometric view typed an `i`
    // into the cell count and left it reading `3i`. Touching the scene is an
    // unambiguous signal that the panel is no longer being typed into.
    const root = host.getRootNode();
    const focused = root instanceof ShadowRoot ? root.activeElement : window.document.activeElement;
    if (focused instanceof HTMLElement && focused !== canvas && focused !== host) focused.blur();

    // Capture keeps the rest of the gesture coming here even once a finger has
    // slid off the canvas or a drag has run out of the window.
    try {
      host.setPointerCapture(event.pointerId);
    } catch {
      // A pointer that ended between the event and this call cannot be
      // captured, and the gesture below simply never receives a move.
    }
    contacts.set(event.pointerId, { x: event.clientX, y: event.clientY });
    viewer.hand(true);
    const touch = event.pointerType !== "mouse";
    const clickable = contacts.size === 1 && (touch || event.button === 0) && !event.ctrlKey && !event.metaKey && !event.altKey;
    const picks = clickable && handlers.picking();
    press = picks || (clickable && handlers.clicking?.())
      ? { picks, pointer: event.pointerId, x: event.clientX, y: event.clientY, at: event.timeStamp, shift: event.shiftKey, touch }
      : null;

    if (touch && contacts.size > 1) {
      beginFingers();
      return;
    }
    if (contacts.size > 1) return;
    // The middle and right buttons pan, as they do in every other viewer; the
    // left button, and any finger, turns the scene.
    if (!touch && (event.button !== 0 || panClick(event))) {
      gesture = { kind: "pan", pointer: event.pointerId, x: event.clientX, y: event.clientY };
      return;
    }
    const drag = handlers.moveBox?.();
    if (drag) {
      gesture = { kind: "box", pointer: event.pointerId, startX: event.clientX, startY: event.clientY, snap: event.shiftKey, drag };
      if (press) press.picks = false;
      return;
    }
    const grip = handlers.gripEdge?.(event.clientX, event.clientY, touch);
    if (grip) {
      gesture = { kind: "repeat", pointer: event.pointerId, startX: event.clientX, startY: event.clientY, drag: grip };
      if (press) press.picks = false;
      showCursor(grip.cursor());
      return;
    }
    beginTurn(event.pointerId, event.clientX, event.clientY, touch);
  };

  const onPointerMove = (event: PointerEvent) => {
    const contact = contacts.get(event.pointerId);
    if (!contact) {
      if (event.pointerType === "touch" || !onCanvas(event.target)) return;
      hover = { x: event.clientX, y: event.clientY };
      if (!hoverFrame) hoverFrame = window.requestAnimationFrame(readHover);
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    contact.x = event.clientX;
    contact.y = event.clientY;
    if (gesture?.kind === "box") gesture.snap = event.shiftKey;
    if (press?.pointer === event.pointerId) {
      const slop = press.touch ? TOUCH_CLICK_SLOP : CLICK_SLOP;
      if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > slop) press = null;
    }
    apply();
  };

  const onPointerUp = (event: PointerEvent) => {
    if (!contacts.delete(event.pointerId)) return;
    event.stopPropagation();
    try {
      host.releasePointerCapture(event.pointerId);
    } catch {
      // Already released, which is the state this wanted anyway.
    }
    if (gesture?.kind === "box" && gesture.pointer === event.pointerId) gesture.drag.end();
    if (gesture?.kind === "repeat" && gesture.pointer === event.pointerId) {
      gesture.drag.end();
      showCursor("");
      hover = { x: event.clientX, y: event.clientY };
      if (!hoverFrame) hoverFrame = window.requestAnimationFrame(readHover);
    }
    const remaining = [...contacts.keys()];
    const clicked = press?.pointer === event.pointerId && event.timeStamp - press.at <= CLICK_TIME ? press : null;
    press = null;
    if (!remaining.length) {
      gesture = null;
      viewer.hand(false);
      if (clicked?.picks) handlers.onPick(clicked.x, clicked.y, clicked.shift || event.shiftKey, clicked.touch);
      if (clicked && handlers.clicking?.()) handlers.onClick?.(clicked.x, clicked.y);
      return;
    }
    // Lifting out of a two-finger gesture leaves a finger still on the glass.
    // It carries on as a turn, started afresh from where that finger is now,
    // rather than snapping the scene to wherever the first of them landed.
    if (gesture?.kind === "fingers") {
      if (remaining.length > 1) {
        beginFingers();
        return;
      }
      const contact = contacts.get(remaining[0]);
      if (contact) beginTurn(remaining[0], contact.x, contact.y, true);
      return;
    }
    // A gesture whose own pointer is still down carries on; one whose pointer
    // just left is over, whatever else is still touching the glass.
    if (gesture && gesture.pointer === event.pointerId) gesture = null;
  };

  /**
   * A pointer the system took away, which is not a pointer that was lifted.
   *
   * A browser cancels the pointers of a gesture it has decided to handle
   * itself, and the cancel arrives where a lift would. Reading it as a lift
   * promoted whichever finger was left into a turn, so a two-finger pan that
   * lost one finger to the browser went on rotating the scene under the other,
   * and the rest of the movement went somewhere nobody asked for.
   *
   * The fingers still down begin a gesture of their own, because they are still
   * there and still moving. A single one is left alone rather than promoted: a
   * cancel is the system taking the gesture, not the hand finishing it.
   */
  const onPointerCancel = (event: PointerEvent) => {
    if (!contacts.delete(event.pointerId)) return;
    event.stopPropagation();
    try {
      host.releasePointerCapture(event.pointerId);
    } catch {
      // Already released, which is the state this wanted anyway.
    }
    if (gesture?.kind === "box" || gesture?.kind === "repeat") gesture.drag.end();
    if (gesture?.kind === "repeat") showCursor("");
    gesture = null;
    press = null;
    if (!contacts.size) viewer.hand(false);
    if (contacts.size > 1) beginFingers();
  };

  const onPointerLeave = () => {
    hover = null;
    handlers.onHover?.(null);
    if (!contacts.size) showCursor("");
  };

  const onContextMenu = (event: MouseEvent) => {
    if (onCanvas(event.target)) event.preventDefault();
  };

  /**
   * Keep one gesture from being read twice.
   *
   * Everything above works in pointer events, which cover a mouse, a finger and
   * a pen with one set of handlers. A page that also listens for the older mouse and touch
   * events instead, and those still fire alongside. Stopping them here at the
   * capture phase leaves its handlers with nothing to act on; cancelling them
   * also stops the browser scrolling the page under a finger and stops a drag
   * across the canvas selecting the text of the panel behind it.
   */
  const blockRaw = (event: Event) => {
    if (!onCanvas(event.target)) return;
    event.stopPropagation();
    if (event.cancelable) event.preventDefault();
  };

  const RAW = ["mousedown", "mousemove", "mouseup", "touchstart", "touchmove", "touchend", "touchcancel"];
  const capture = { capture: true, passive: false } as const;

  host.addEventListener("wheel", onWheel, capture);
  host.addEventListener("pointerdown", onPointerDown, capture);
  host.addEventListener("pointermove", onPointerMove, capture);
  host.addEventListener("pointerup", onPointerUp, capture);
  host.addEventListener("pointercancel", onPointerCancel, capture);
  host.addEventListener("pointerleave", onPointerLeave);
  host.addEventListener("contextmenu", onContextMenu, capture);
  for (const name of RAW) host.addEventListener(name, blockRaw, capture);

  return () => {
    host.removeEventListener("wheel", onWheel, capture);
    host.removeEventListener("pointerdown", onPointerDown, capture);
    host.removeEventListener("pointermove", onPointerMove, capture);
    host.removeEventListener("pointerup", onPointerUp, capture);
    host.removeEventListener("pointercancel", onPointerCancel, capture);
    host.removeEventListener("pointerleave", onPointerLeave);
    window.cancelAnimationFrame(hoverFrame);
    showCursor("");
    host.removeEventListener("contextmenu", onContextMenu, capture);
    for (const name of RAW) host.removeEventListener(name, blockRaw, capture);
  };
}
