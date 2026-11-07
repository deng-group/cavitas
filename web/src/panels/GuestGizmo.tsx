import { useRuntime } from "../state/runtime";
import { useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { useScene } from "../state/store";
import { multiply, rotate } from "../viewer/pivot";
import { rotationFromAngles } from "../lib/math";
import {
  angleOn,
  angleRound,
  armsAlong,
  AXES,
  BOX,
  handleAt,
  REACH,
  ringsFor,
  sameHandle,
  shortest,
  SNAP,
  TO_DEGREES,
  type Arm,
  type Handle,
  type Point,
  type Ring,
} from "../viewer/gizmo";
import { GizmoFace } from "../viewer/GizmoFace";
import { slidPose, turnedPose } from "../lib/pose-moves";
import type { Pose, Vec3 } from "../types";

/** The face is drawn 1:1, at the corner triad's own size, so this is the panel's 11px. */
const LABEL_SIZE = 11;
/** A slide is snapped, under shift, to this many angstroms. */
const SLIDE_SNAP = 0.1;
/** An axis seen nearly end on is slid as though it were this far across the screen. */
const PLANAR_FLOOR = 0.25;

/** A turn of `degrees` about an axis, as a `[x, y, z, w]` quaternion. */
function turnAbout(axis: Vec3, degrees: number): number[] {
  const half = (degrees * Math.PI) / 360;
  return [axis[0] * Math.sin(half), axis[1] * Math.sin(half), axis[2] * Math.sin(half), Math.cos(half)];
}

/**
 * The one view the gizmo is drawn from, fixed to the cavity and not the camera.
 *
 * The pose is relative to the cavity, so its gizmo is too: turning the scene
 * turns the picture of the structure and leaves the guest's pose, and its
 * gizmo, exactly where they were. Seen straight down z, the X and Y rings would
 * be two straight lines with no angle to drag round, so the view is tipped
 * down twenty degrees and round twenty-five, where no axis is ever end on and
 * every ring is an ellipse a hand can follow.
 */
const VIEW = multiply(turnAbout([0, 1, 0], -25), turnAbout([1, 0, 0], 20));

/** The guest's own three axes in the world, as its pose has turned them. */
function bodyAxes(pose: Pose): Vec3[] {
  const rotation = rotationFromAngles(pose.angles);
  return [0, 1, 2].map((axis) => rotation.map((row) => row[axis]) as Vec3);
}

/** The arms of the guest's own axes, as the gizmo's view shows them. */
function guestArms(pose: Pose): Arm[] {
  return armsAlong(bodyAxes(pose).map((axis) => rotate(VIEW, axis)));
}

/** A direction on the gizmo's screen, as the direction in the cavity's frame it shows. */
function toCavity(direction: Vec3): Vec3 {
  return rotate(VIEW, direction, true);
}

interface Grab {
  handle: Handle;
  pointer: number;
  start: Pose;
  from: Point;
  basis: Ring["basis"] | null;
  angle: number;
  turned: number;
  /** The arm as the drag began, for a slide along it. */
  arm: Arm | null;
  /** The guest's own axes as the drag began: what a ring turns about and an arm slides along. */
  axes: Vec3[];
}

interface Spot {
  clientX: number;
  clientY: number;
  shiftKey: boolean;
}

function signed(value: number, digits: number): string {
  return `${value < 0 ? "−" : "+"}${Math.abs(value).toFixed(digits)}`;
}

/** Lucide's `move-horizontal` and `move`, with their heads filled. */
const SLIDE_GLYPH = '<path d="M2 12h20"/><path d="m18 8 4 4-4 4z"/><path d="m6 8-4 4 4 4z"/>';
const PLANE_GLYPH =
  '<path d="M12 2v20M2 12h20"/><path d="m15 19-3 3-3-3z"/><path d="m19 9 3 3-3 3z"/><path d="m5 9-3 3 3 3z"/><path d="m9 5 3-3 3 3z"/>';

/**
 * A cursor drawn from one of those glyphs, white on a dark halo so it reads on
 * either theme's scene, turned to the direction the drag will move the guest.
 */
function glyphCursor(glyph: string, degrees = 0): string {
  const turn = `rotate(${degrees.toFixed(1)} 16 16) translate(4 4)`;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">` +
    `<g transform="${turn}" stroke-linecap="round" stroke-linejoin="round">` +
    `<g fill="#000" stroke="#000" stroke-opacity=".55" fill-opacity=".55" stroke-width="4.5">${glyph}</g>` +
    `<g fill="#fff" stroke="#fff" stroke-width="2">${glyph}</g></g></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 16 16, move`;
}

function cursorFor(handle: Handle | null, arms: readonly Arm[]): string {
  if (!handle) return "default";
  if (handle.kind === "hub") return glyphCursor(PLANE_GLYPH);
  if (handle.kind === "ball") {
    const arm = arms[handle.axis];
    return glyphCursor(SLIDE_GLYPH, (Math.atan2(arm.unitY, arm.unitX) * 180) / Math.PI);
  }
  return "grab";
}

/**
 * The guest's own gizmo: the corner triad, turned on the molecule instead.
 *
 * Its arms are the guest's own three axes in the cavity's frame, seen from one
 * fixed view, so the gizmo moves when the pose does and never when the scene
 * is turned: at no pose X, Y and Z are the cavity's, and after a turn they
 * point where the guest now points.
 * What a drag does is locked to one quantity at a time, because a molecule
 * that drifts off the axis it was being turned about is the complaint every
 * free-drag tool earns:
 *
 * - a ring turns the guest about that axis of its own, through its centre of mass;
 * - the pale outer ring turns it about the gizmo's line of sight;
 * - an arm end slides it along that axis of its own, one arm's length to the angstrom;
 * - the hub in the middle slides it in the gizmo's plane;
 * - anywhere else, the panel either side included, tumbles it.
 *
 * Shift snaps a turn to fifteen degrees and a slide to a tenth of an angstrom,
 * both counted from where the drag began. Every drag is read against the pose
 * it started at and written as the six numbers under it, so the fields are
 * always the truth and this is a faster way to reach them.
 */
export function GuestGizmo({ label, disabled = false }: { label: string; disabled?: boolean }) {
  const runtime = useRuntime();
  const setPose = useScene((state) => state.setPose);
  const hitRef = useRef<SVGCircleElement>(null);
  const areaRef = useRef<HTMLDivElement>(null);
  const grabRef = useRef<Grab | null>(null);
  const dragFrame = useRef(0);
  const pose = useScene((state) => state.poses[label]);
  const [hot, setHot] = useState<Handle | null>(null);
  const [readout, setReadout] = useState<string | null>(null);

  useEffect(
    () => () => {
      cancelAnimationFrame(dragFrame.current);
      dragFrame.current = 0;
      grabRef.current = null;
    },
    [],
  );

  if (!pose) return null;
  const arms = guestArms(pose);
  const rings = ringsFor(arms);

  const at = (spot: Spot): Point | null => {
    const box = hitRef.current?.ownerSVGElement?.getBoundingClientRect();
    if (!box?.width || !box.height) return null;
    return {
      x: ((spot.clientX - box.left) / box.width) * BOX,
      y: ((spot.clientY - box.top) / box.height) * BOX,
    };
  };

  const apply = (spot: Spot): void => {
    const grab = grabRef.current;
    const point = grab && at(spot);
    if (!grab || !point) return;
    const dx = point.x - grab.from.x;
    const dy = point.y - grab.from.y;
    const kind = grab.handle.kind;

    if (kind === "ring" || kind === "roll") {
      const now = grab.basis ? angleOn(grab.basis, point) : angleRound(point);
      grab.turned += shortest(now - grab.angle);
      grab.angle = now;
      const total = spot.shiftKey ? Math.round(grab.turned / SNAP) * SNAP : grab.turned;
      const axis = kind === "ring" ? grab.axes[grab.handle.axis] : toCavity([0, 0, 1]);
      setPose(label, turnedPose(grab.start, axis, total));
      setReadout(`${kind === "ring" ? AXES[grab.handle.axis].name : "roll"} ${signed(total * TO_DEGREES, 0)}°`);
      return;
    }

    if (kind === "ball" && grab.arm) {
      const along = (dx * grab.arm.unitX + dy * grab.arm.unitY) / (REACH * Math.max(grab.arm.planar, PLANAR_FLOOR));
      const distance = spot.shiftKey ? Math.round(along / SLIDE_SNAP) * SLIDE_SNAP : along;
      const axis = grab.axes[grab.handle.axis];
      setPose(label, slidPose(grab.start, [axis[0] * distance, axis[1] * distance, axis[2] * distance]));
      setReadout(`${AXES[grab.handle.axis].name} ${signed(distance, 2)} Å`);
      return;
    }

    if (kind === "hub") {
      const snapped = (value: number) => (spot.shiftKey ? Math.round(value / SLIDE_SNAP) * SLIDE_SNAP : value);
      const right = snapped(dx / REACH);
      const up = snapped(-dy / REACH);
      setPose(label, slidPose(grab.start, toCavity([right, up, 0])));
      setReadout(`${Math.hypot(right, up).toFixed(2)} Å`);
      return;
    }

    const length = Math.hypot(dx, dy);
    if (!length) return;
    const axis = toCavity([dy / length, dx / length, 0]);
    setPose(label, turnedPose(grab.start, axis, (length / BOX) * Math.PI));
  };

  const onPointerDown = (event: ReactPointerEvent) => {
    if (disabled) return;
    const point = at(event);
    const start = useScene.of(runtime).getState().poses[label];
    if (!point || !start) return;
    event.preventDefault();
    event.stopPropagation();
    const target = handleAt(arms, rings, point, { hub: true, backs: false });
    try {
      areaRef.current?.setPointerCapture(event.pointerId);
    } catch {
      // A pointer that ended before it could be captured simply moves nothing.
    }
    grabRef.current = {
      handle: target,
      pointer: event.pointerId,
      start,
      from: point,
      basis: target.kind === "ring" ? rings[target.axis].basis : null,
      angle: target.kind === "ring" ? angleOn(rings[target.axis].basis, point) : angleRound(point),
      turned: 0,
      arm: target.kind === "ball" ? arms[target.axis] : null,
      axes: bodyAxes(start),
    };
    setHot(target);
  };

  const onPointerMove = (event: ReactPointerEvent) => {
    const grab = grabRef.current;
    if (!grab || grab.pointer !== event.pointerId) {
      if (disabled) return;
      const point = at(event);
      const over = point ? handleAt(arms, rings, point, { hub: true, backs: false }) : null;
      if (!sameHandle(over, hot)) setHot(over);
      return;
    }
    event.preventDefault();
    event.stopPropagation();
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
    apply({ clientX: event.clientX, clientY: event.clientY, shiftKey: event.shiftKey });
    grabRef.current = null;
    setReadout(null);
    setHot(null);
    try {
      areaRef.current?.releasePointerCapture(event.pointerId);
    } catch {
      // Already released.
    }
  };

  const lit = (candidate: Handle): boolean =>
    sameHandle(hot, candidate) || sameHandle(grabRef.current?.handle ?? null, candidate);

  // The whole row takes the pointer, not only the gizmo's circle, and a margin
  // above and below it: a press on the empty panel around it tumbles the
  // guest, as a press on the scene beside the corner triad turns the scene.
  return (
    <div
      ref={areaRef}
      data-guest-gizmo-area
      className={`touch-none py-3 select-none ${disabled ? "pointer-events-none opacity-40" : ""}`}
      style={{ cursor: cursorFor(hot, arms) }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onPointerLeave={() => {
        if (!grabRef.current) setHot(null);
      }}
    >
      <div data-guest-gizmo={label} className="relative mx-auto h-[var(--gizmo-size)] w-[var(--gizmo-size)]">
        {/* The drag's running total in the panel's own numeric type, not the
            scene's: this gizmo stands on the panel, among its readouts. */}
        {readout && (
          <p className="pointer-events-none absolute inset-x-0 -top-1 text-center font-mono text-[11px] tabular-nums text-ink">
            {readout}
          </p>
        )}
        <GizmoFace
          arms={arms}
          rings={rings}
          lit={lit}
          reached
          readout={null}
          hitRef={hitRef}
          cursor={cursorFor(hot, arms)}
          label={`Turn and slide ${label}`}
          hub
          guided
          hitArea={false}
          weight={500}
          labelSize={LABEL_SIZE}
        />
      </div>
    </div>
  );
}
