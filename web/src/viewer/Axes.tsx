import { type Runtime, onlyRuntime, useRuntime } from "../state/runtime";
import { useEffect, useId, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import { subscribeView, useViewerHandle, type ViewerHandle } from "./handle";
import { lookAlong, lookAlongDirection } from "./camera";
import { useScene } from "../state/store";
import { axesBasis, axesPlacement, axesSide, blockCorners, boundsOf, type Square } from "./axes-layout";
import { AXES_LARGEST, AXES_SMALLEST } from "../settings/schema-layout";
import { cellOffset } from "../lib/math";
import { rotate, toCamera, trackball, translationHolding, turnAbout } from "./pivot";
import {
  angleOn,
  angleRound,
  armsFor,
  BALL_REACH,
  BOX,
  handleAt,
  ORBIT_GAIN,
  ringsFor,
  sameHandle,
  shortest,
  SLOP,
  SNAP,
  TO_DEGREES,
  type Arm,
  type Handle,
  type Point,
  type Ring,
} from "./gizmo";
import { GizmoFace } from "./GizmoFace";
import { triadKey, triadPainter } from "./gizmo-figure";
import { htmlBoot } from "../state/html-boot";

/** Whether a resting turn writes the triad straight onto its elements; `window.__CAVITAS_GIZMO_REACT__ = true` renders it each turn. */
const PAINTS_AT_REST = htmlBoot("__CAVITAS_GIZMO_REACT__") !== true;
import type { Vec3 } from "../types";

/** A drag in progress, measured from the view it started in. */
interface Grab {
  handle: Handle;
  pointer: number;
  view: number[];
  startX: number;
  startY: number;
  /**
   * The plane the drag is being read in, frozen as it began.
   *
   * A ring turns with the scene it is turning, so measuring against the ring as
   * it now stands is measuring against something the drag itself is moving:
   * every frame gives back part of the turn it just made, and the scene ends up
   * following the pointer at about half its rate. The plane the drag started in
   * is fixed, and the turn is read in that, as `trackball` reads a tumble from
   * the view it began in.
   */
  basis: Ring["basis"] | null;
  /** The angle last read off that plane, and the turn accumulated through it. */
  angle: number;
  turned: number;
  moved: boolean;
  /** The fully opaque subject, held where it was when the gesture began. */
  pivot: { point: Vec3; target: Vec3 } | null;
}

/** A pointer position, as much of one as anything here reads. */
interface Spot {
  clientX: number;
  clientY: number;
  shiftKey: boolean;
}

/**
 * The camera the gizmo reads and turns: a viewer's own, or a split page's copy
 * of a notebook pane's (`shell/pane-axes.ts`).
 */
export interface GizmoCamera {
  getView(): number[];
  setView(view: number[]): void;
  /** The fully opaque subject a turn holds in place, if any. */
  center(): Vec3 | null;
  /** Call `laid` whenever the view has moved, in the frame that draws it, and commit what it sets there. */
  watch(laid: () => void): () => void;
}

/** A viewer's own camera: its view is laid out in the animation frame that draws it. */
function viewerCamera(handle: ViewerHandle, runtime: Runtime = onlyRuntime()): GizmoCamera {
  const viewer = handle.viewer;
  return {
    getView: () => viewer.getView(),
    setView: (view) => viewer.setView(view),
    center: () => handle.rotationCenter(),
    watch(laid) {
      let due = false;
      let live = true;
      const unsubscribe = subscribeView(() => {
        if (due) return;
        due = true;
        // Heard right after the draw, and committed once the frame's callback
        // has drawn every pane, before that frame is painted: an animation frame
        // asked for here is the next one, a frame behind the scene, and in a
        // split it ran ahead of every pane's next draw.
        queueMicrotask(() => {
          due = false;
          if (live) flushSync(laid);
        });
      }, runtime);
      return () => {
        live = false;
        unsubscribe();
      };
    },
  };
}

/** Whether two placements of the square are the same, so laying one again renders nothing. */
function sameSquare(last: Square | null, next: Square | null): boolean {
  return last === next || (!!last && !!next && last.left === next.left && last.top === next.top && last.size === next.size);
}

function cursorFor(handle: Handle | null): "move" | "pointer" | "grab" {
  if (!handle || handle.kind === "orbit") return "move";
  if (handle.kind === "ball") return "pointer";
  return "grab";
}

/**
 * A camera-synchronised orientation gizmo, in the corner of the scene.
 *
 * Which way is up is the one thing a rotated structure stops saying for itself,
 * so the gizmo is on by default: it is 112 pixels of chrome that answers a
 * question every screenshot of a crystal otherwise leaves open.
 *
 * It is also the one control that turns the scene by a quantity rather than by
 * feel, which is what the navigation cube in the corner of every CAD viewer is
 * for, and what a trackball drag — a turn about whichever axis happens to lie
 * across the drag — can never be. At rest it is the triad alone; the rings and
 * the far ends of the axes fade up when the pointer comes to it, because three
 * rings drawn over a structure at all times are a cage around a picture nobody
 * asked to have caged, and they are only ever wanted by a hand already on its
 * way. A finger, which has no hover to give, still finds them: what a press
 * lands on is worked out from where they are, drawn or not.
 *
 * - Clicking an arm looks straight down that axis; clicking the hollow dot
 *   opposite looks down the other end of it. Six exact views, a click each,
 *   with the zoom and the framing left where they were.
 * - Dragging one of the three rings turns the scene about that axis and no
 *   other. The ring around the x arm is a circle drawn in the y-z plane, so
 *   following it round is the gesture that separates one axis from the rest.
 *   Holding shift snaps the turn to fifteen degrees, and the angle is read out
 *   above the gizmo as it goes.
 * - The pale outer ring rolls the scene in the plane of the glass, which is the
 *   turn that levels a structure for a figure.
 * - Dragging anywhere else inside it tumbles the scene as a drag on the canvas
 *   does, so the gizmo is never a dead patch of the picture.
 *
 * Everything outside that outer ring is left to the scene: the gizmo takes the
 * pointer on one circle of its own rather than on the square it is drawn in, so
 * the corner of the canvas is still the canvas.
 *
 * The arms are laid out from the view quaternion 3Dmol already reports on every
 * camera change, so nothing here polls and nothing re-renders the scene. An arm
 * pointing at the camera collapses to a dot rather than to a zero-length arrow
 * with an undefined direction, and the arms are painted back to front so the
 * near one crosses over the far one.
 */
export function Axes({
  immersive = false,
  camera: given,
  hidden = false,
  basis: sent,
}: {
  immersive?: boolean;
  camera?: GizmoCamera;
  hidden?: boolean;
  /** The directions a split page is told a pane's triad draws; a viewer's own reads its scene. */
  basis?: { names: string[]; directions: Vec3[] };
}) {
  const runtime = useRuntime();
  const viewerHandle = useViewerHandle();
  const lattice = useScene((state) => state.document.lattice);
  const axes = useScene((state) => state.settings.axes);
  const repeat = useScene((state) => state.settings.repeat);
  const window = useScene((state) => state.settings.window);
  // With the chrome on, the triad stands on the same frost as the caption, so the two corners match.
  const chrome = useScene((state) => state.settings.showChrome);
  const basis = useMemo(() => sent ?? axesBasis(lattice, axes), [sent, lattice, axes]);
  const [square, setSquare] = useState<Square | null>(null);
  const own = useMemo(() => (viewerHandle ? viewerCamera(viewerHandle, runtime) : null), [viewerHandle]);
  const handle = given ?? own;
  const labelId = useId();
  const hitRef = useRef<SVGCircleElement>(null);
  const grabRef = useRef<Grab | null>(null);
  const dragFrame = useRef(0);
  // The arms as last laid out. At rest a turn writes them straight onto the triad (`paintTriad`) and renders nothing;
  // a render reads them here, so it always draws what is on screen (`spec/rendering/md60.md`, "The gizmo without React").
  const armsRef = useRef<Arm[] | null>(null);
  const drawnKey = useRef("");
  const painter = useMemo(triadPainter, []);
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  const [hot, setHot] = useState<Handle | null>(null);
  const hotRef = useRef<Handle | null>(null);
  hotRef.current = hot;
  const [turn, setTurn] = useState<{ label: string; degrees: number } | null>(null);

  /**
   * Take `next` as the arms on screen. At rest (nothing hovered or held), with the triad drawn by the same elements
   * (`triadKey`), the numbers are written onto them and nothing renders; otherwise the face renders again.
   */
  const layArms = (next: Arm[]): void => {
    armsRef.current = next;
    const svg = hitRef.current?.ownerSVGElement;
    const resting = hotRef.current === null && grabRef.current === null;
    if (PAINTS_AT_REST && resting && svg && triadKey(next) === drawnKey.current && painter.paint(svg, next)) return;
    redraw();
  };
  // The elements a render drew, which a resting turn may write onto.
  useLayoutEffect(() => {
    drawnKey.current = armsRef.current && !hidden ? triadKey(armsRef.current) : "";
    painter.forget();
  });

  useEffect(() => {
    // A triad drawn by someone else (a notebook's page) only holds its place.
    if (!handle) return;
    // Beside the box or on a point of it, the square moves with the view; in a
    // corner of the picture it is the stylesheet's to place.
    const measured = !given && viewerHandle && axes.anchor !== "picture";
    const place = () => {
      if (!measured) return;
      const viewer = viewerHandle.viewer;
      const host = viewerHandle.host;
      const box = boundsOf(blockCorners(lattice, { repeat, window }).map((corner) => viewer.project(corner)));
      const point = viewer.project(cellOffset(lattice.matrix, axes.point as Vec3));
      const next = axesPlacement({ width: host.clientWidth, height: host.clientHeight }, axes, box, point);
      setSquare((last) => (sameSquare(last, next) ? last : next));
    };
    const lay = () => {
      if (!hidden) layArms(armsFor(handle.getView(), basis.directions));
      place();
    };
    const unwatch = handle.watch(lay);
    lay();
    if (!measured) setSquare(null);
    return unwatch;
  }, [handle, hidden, basis, given, viewerHandle, axes, lattice, repeat, window]);

  // A share of the picture follows the scene's own box, which a split, a notebook cell or a window resize changes.
  const [hostSize, setHostSize] = useState<{ width: number; height: number } | null>(null);
  useEffect(() => {
    const host = viewerHandle?.host;
    if (given || !host || axes.unit !== "view") return;
    const measure = () => setHostSize({ width: host.clientWidth, height: host.clientHeight });
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    measure();
    return () => observer.disconnect();
  }, [given, viewerHandle, axes.unit]);

  // A drag still live when the gizmo goes away — the panel hiding it, the scene
  // being replaced — would otherwise leave a frame queued against a dead viewer.
  useEffect(
    () => () => {
      cancelAnimationFrame(dragFrame.current);
      dragFrame.current = 0;
      grabRef.current = null;
    },
    [],
  );

  // The stylesheet places the square at the bottom left, past the rail and the
  // list; another corner of the picture is its margin from that corner, and a
  // square beside the box or on a point is placed outright.
  const inCorner = {
    ...(axes.corner.startsWith("top") ? { top: axes.margin, bottom: "auto" } : {}),
    ...(axes.corner.endsWith("right") ? { right: axes.margin, left: "auto" } : {}),
  };
  const side = square?.size ?? (axes.unit === "px" ? axes.size : axes.unit === "view" && hostSize ? axesSide(hostSize, axes, null) : AXES_LARGEST);
  const placed: Record<string, string | number> = {
    "--gizmo-size": `${side || AXES_SMALLEST}px`,
    // Too small a pane draws no key, but the triad stays laid out: a saved picture is drawn from it.
    ...(given || side ? {} : { visibility: "hidden" }),
    "--gizmo-margin": `${axes.margin}px`,
    "--color-gizmo-light": axes.ink,
    ...(square ? { left: square.left, top: square.top, right: "auto", bottom: "auto" } : inCorner),
  };

  if (hidden) {
    return (
      <div
        className="scene-gizmo pointer-events-none absolute h-[var(--gizmo-size)] w-[var(--gizmo-size)]"
        style={{ ...placed, visibility: "hidden" }}
      />
    );
  }
  const arms = armsRef.current;
  if (!arms) return null;
  const rings = ringsFor(arms);

  /** Where a pointer is, in the gizmo's own coordinates. */
  const at = (spot: Spot): Point | null => {
    const box = hitRef.current?.ownerSVGElement?.getBoundingClientRect();
    if (!box?.width || !box.height) return null;
    return {
      x: ((spot.clientX - box.left) / box.width) * BOX,
      y: ((spot.clientY - box.top) / box.height) * BOX,
    };
  };

  /** How wide the gizmo is drawn, for reading a tumble off a drag across it. */
  const span = (): number => hitRef.current?.ownerSVGElement?.getBoundingClientRect().width || BOX;

  /** Move the camera to where the drag now asks for, from the view it began in. */
  const apply = (spot: Spot): void => {
    const grab = grabRef.current;
    const viewer = handle;
    if (!grab || !viewer) return;
    const point = at(spot);
    if (!point) return;

    const holdPivot = (turned: number[]): number[] => {
      if (!grab.pivot) return turned;
      const held = translationHolding(turned, grab.pivot.point, grab.pivot.target);
      return [held[0], held[1], held[2], turned[3], ...turned.slice(4, 8)];
    };

    if (grab.handle.kind === "orbit" || grab.handle.kind === "ball" || grab.handle.kind === "hub") {
      const width = span();
      const turned = trackball(
        grab.view.slice(4, 8),
        ((spot.clientX - grab.startX) / width) * ORBIT_GAIN,
        ((spot.clientY - grab.startY) / width) * ORBIT_GAIN,
      );
      viewer.setView(holdPivot([...grab.view.slice(0, 4), ...turned]));
      return;
    }

    const axis =
      grab.handle.kind === "ring"
        ? basis.directions[grab.handle.axis]
        : // The world axis the camera is looking down. Turning about it on the
          // right of the view's own rotation is turning about camera z on the
          // left, which is the roll, so the outer ring needs no second formula.
          rotate(grab.view.slice(4, 8), [0, 0, 1], true);
    const now = grab.basis ? angleOn(grab.basis, point) : angleRound(point);
    grab.turned += shortest(now - grab.angle);
    grab.angle = now;
    const total = spot.shiftKey ? Math.round(grab.turned / SNAP) * SNAP : grab.turned;
    viewer.setView(holdPivot(turnAbout(grab.view, axis, total)));
    setTurn({
      label: grab.handle.kind === "ring" ? basis.names[grab.handle.axis] : "roll",
      degrees: total * TO_DEGREES,
    });
  };

  const onPointerDown = (event: ReactPointerEvent) => {
    if (!handle) return;
    const point = at(event);
    if (!point) return;
    event.preventDefault();
    event.stopPropagation();
    const target = handleAt(arms, rings, point);
    try {
      hitRef.current?.setPointerCapture(event.pointerId);
    } catch {
      // A pointer that ended between the event and this call cannot be
      // captured, and the drag below simply never receives a move.
    }
    const view = handle.getView();
    const center = handle.center();
    grabRef.current = {
      handle: target,
      pointer: event.pointerId,
      view,
      startX: event.clientX,
      startY: event.clientY,
      basis: target.kind === "ring" ? rings[target.axis].basis : null,
      angle: target.kind === "ring" ? angleOn(rings[target.axis].basis, point) : angleRound(point),
      turned: 0,
      moved: false,
      pivot: center ? { point: center, target: toCamera(view, center) } : null,
    };
    setHot(target);
  };

  const onPointerMove = (event: ReactPointerEvent) => {
    const grab = grabRef.current;
    if (!grab || grab.pointer !== event.pointerId) {
      const point = at(event);
      const over = point ? handleAt(arms, rings, point) : null;
      if (!sameHandle(over, hot)) setHot(over);
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (Math.hypot(event.clientX - grab.startX, event.clientY - grab.startY) > SLOP) {
      grab.moved = true;
    }
    // One camera write per painted frame, as every other gesture here does: a
    // pointer reports coalesced moves far faster than a display can show them.
    const spot: Spot = { clientX: event.clientX, clientY: event.clientY, shiftKey: event.shiftKey };
    if (dragFrame.current) cancelAnimationFrame(dragFrame.current);
    dragFrame.current = requestAnimationFrame(() => {
      dragFrame.current = 0;
      apply(spot);
    });
  };

  const onPointerUp = (event: ReactPointerEvent) => {
    const grab = grabRef.current;
    if (!grab || grab.pointer !== event.pointerId) return;
    event.stopPropagation();
    cancelAnimationFrame(dragFrame.current);
    dragFrame.current = 0;
    // Where the pointer finished, before the drag is let go of: the last move
    // of a quick one may still be waiting on the frame just cancelled, and a
    // turn that stopped a degree short of where it was released is a turn that
    // did not do what it said.
    if (grab.moved) {
      apply({ clientX: event.clientX, clientY: event.clientY, shiftKey: event.shiftKey });
    }
    grabRef.current = null;
    setTurn(null);
    try {
      hitRef.current?.releasePointerCapture(event.pointerId);
    } catch {
      // Already released, which is the state this wanted anyway.
    }
    // A press on an axis end that went nowhere is a click, and a click is the
    // snap. One that travelled has been tumbling the scene on its way.
    if (grab.handle.kind === "ball" && !grab.moved && handle) {
      look(grab.handle.axis, grab.handle.sign, grab.pivot?.point ?? null);
    }
  };

  /** Look down one arm: the exact cartesian views, or any direction the triad draws. */
  const look = (axis: number, sign: number, pivot: Vec3 | null): void => {
    if (!handle) return;
    if (!sent && axes.labels === "xyz") lookAlong(handle, axis, sign, pivot);
    else lookAlongDirection(handle, basis.directions[axis].map((value) => value * sign) as Vec3, pivot);
  };

  const snap = (event: ReactKeyboardEvent, axis: number, sign: number) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    if (handle) look(axis, sign, handle.center());
  };

  const lit = (candidate: Handle): boolean =>
    sameHandle(hot, candidate) || sameHandle(grabRef.current?.handle ?? null, candidate);

  // The pointer is somewhere on the gizmo, or holding it. Anything it can be
  // dragged by is drawn only then; at rest the corner of the scene is a triad.
  const reached = hot !== null || grabRef.current !== null;
  // What a hovered or focused ball would do, named above the gizmo rather than
  // beside the ball: a title for the whole triad, which never covers an arm and
  // never moves as the pointer walks from one ball to the next.
  const ballLabel =
    hot?.kind === "ball"
      ? `Look along ${hot.sign > 0 ? "+" : "−"}${basis.names[hot.axis]}`
      : null;

  // Somewhere for a keyboard to land, and a name for a screen reader to read:
  // the pointer is answered by `handleAt`, which can take a click that misses a
  // four-pixel arrowhead.
  const armControls = (index: number, arm: Arm) =>
    ([1, -1] as const).map((sign) => (
      <circle
        key={sign}
        cx={sign > 0 ? arm.x : BOX - arm.x}
        cy={sign > 0 ? arm.y : BOX - arm.y}
        r={BALL_REACH}
        data-control={sign}
        fill="none"
        role="button"
        tabIndex={0}
        aria-label={`Look along ${sign > 0 ? "+" : "−"}${basis.names[index]}`}
        aria-describedby={sameHandle(hot, { kind: "ball", axis: index, sign }) ? labelId : undefined}
        onFocus={() => setHot({ kind: "ball", axis: index, sign })}
        onBlur={() => {
          if (!grabRef.current) setHot(null);
        }}
        onKeyDown={(event) => snap(event, index, sign)}
      />
    ));

  // Contained (size, layout, style): the triad redrawn on every turn of the camera is laid out on its own, not with the
  // whole page, which a played frame paid for every present (`spec/rendering/md60.md`, "Pipelined presents").
  return (
    <div
      className={`scene-gizmo pointer-events-none absolute z-[var(--z-overlay)] h-[var(--gizmo-size)] w-[var(--gizmo-size)] [contain:size_layout_style] ${immersive ? "immersive-axis" : ""} ${chrome && !given ? "glass" : ""}`}
      style={given ? undefined : placed}
      data-reached={reached ? "" : undefined}
      data-labelled={ballLabel !== null ? "" : undefined}
    >
      {/* The square takes no pointer at all; the circle in it does. Everything
          outside that circle — the corners of the box, and the label margins — is
          still the scene, and a drag begun there turns the structure, not this. */}
      <GizmoFace
        arms={arms}
        rings={rings}
        lit={lit}
        reached={reached}
        readout={
          turn ? `${turn.label} ${turn.degrees < 0 ? "−" : "+"}${Math.abs(turn.degrees).toFixed(0)}°` : null
        }
        hitRef={hitRef}
        cursor={cursorFor(hot)}
        label={`Orientation axes ${basis.names.join(", ")}`}
        names={basis.names}
        labelSize={given ? undefined : (12 * BOX) / (side || AXES_SMALLEST)}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={() => {
          if (!grabRef.current) setHot(null);
        }}
        armControls={armControls}
      />
      {/* The title sits above the box, so the gizmo itself stays uncovered. */}
      <span
        id={labelId}
        aria-hidden={ballLabel === null}
        className="pointer-events-none absolute bottom-full left-1/2 mb-1 -translate-x-1/2 whitespace-nowrap text-[11px] font-semibold leading-none text-ink transition-opacity duration-[var(--dur-fast)] ease-[var(--ease)]"
        style={{
          opacity: ballLabel === null ? 0 : 1,
          // The scene runs under the title, so it carries its own halo rather
          // than a surface, the way the turn readout inside the gizmo does.
          // On the chrome's square, which grows to take the title in, it is plain text.
          textShadow: chrome && !given
            ? undefined
            : "0 1px 2px var(--color-ink-faint), 0 -1px 2px var(--color-ink-faint), 1px 0 2px var(--color-ink-faint), -1px 0 2px var(--color-ink-faint)",
        }}
      >
        {ballLabel}
      </span>
    </div>
  );
}
