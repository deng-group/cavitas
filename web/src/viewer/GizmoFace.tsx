import { useRef, type PointerEvent as ReactPointerEvent, type ReactNode, type Ref } from "react";
import { arc, AXES, BOX, CENTRE, HEAD_ON, HEAD_SHARE, REACH, ROLL_RING, type Arm, type Handle, type Ring } from "./gizmo";

/**
 * How an orientation gizmo is drawn: the triad, its rings and its far ends.
 *
 * The corner gizmo and a cavity page's guest gizmo are the same picture, so a
 * hand that has learned one has learned the other. What a drag on it does is
 * the caller's; this is only the drawing, and the one circle that takes the
 * pointer.
 */
export function GizmoFace({
  arms,
  rings,
  lit,
  reached,
  readout,
  hitRef,
  cursor,
  label,
  names,
  hub = false,
  guided = false,
  hitArea = true,
  weight = 700,
  labelSize = 12,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerLeave,
  armControls,
}: {
  arms: Arm[];
  rings: Ring[];
  lit(handle: Handle): boolean;
  /** Whether the rings and far ends are drawn, which is whenever a hand is near. */
  reached: boolean;
  /** What the drag in hand has done so far, read out above the triad. */
  readout: string | null;
  hitRef: Ref<SVGCircleElement>;
  cursor: string;
  label: string;
  /** What each arm is called, when it is not the cartesian X, Y and Z. */
  names?: readonly string[];
  /** Draw the centre hub a guest is slid by. */
  hub?: boolean;
  /**
   * Draw the guest's reading of an arm: no far ends, since there is no view to
   * look along, and an arm in hand drawn heavier along the whole line it slides
   * on, with the other two stepped back.
   */
  guided?: boolean;
  /** Off when the caller takes the pointer over a larger area of its own. */
  hitArea?: boolean;
  /** The axis letters' weight: the scene's type is heavier than the panel's. */
  weight?: number;
  /**
   * The axis letters' size in the gizmo's own units. The face is drawn at
   * whatever size its box is given, so a caller that draws it larger than
   * `BOX` pixels sets this to keep the letters at its own type size.
   */
  labelSize?: number;
  onPointerDown?(event: ReactPointerEvent): void;
  onPointerMove?(event: ReactPointerEvent): void;
  onPointerUp?(event: ReactPointerEvent): void;
  onPointerLeave?(): void;
  /** Anything the caller lays over one arm, such as a keyboard target. */
  armControls?: (index: number, arm: Arm) => ReactNode;
}) {
  // Faded out, the rings and far ends keep the place they were last seen at:
  // redrawn on every turn they cost each pane of a split a restyle a frame for
  // nothing anyone sees. A press finds them by arithmetic (`handleAt`), not here.
  const seen = useRef({ arms, rings });
  if (reached) seen.current = { arms, rings };
  const faded = seen.current;
  // Back to front, so the arm nearest the eye is drawn over the ones behind it.
  const order = AXES.map((axis, index) => ({ axis, arm: arms[index], index })).sort(
    (left, right) => left.arm.depth - right.arm.depth,
  );
  return (
    <svg
      viewBox={`0 0 ${BOX} ${BOX}`}
      role="group"
      aria-label={label}
      className="pointer-events-none h-full w-full touch-none select-none"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onPointerLeave={onPointerLeave}
    >
      <circle
        ref={hitRef}
        cx={CENTRE}
        cy={CENTRE}
        r={CENTRE}
        fill="transparent"
        style={{ pointerEvents: hitArea ? "auto" : "none", cursor }}
      />
      {/* Everything the gizmo can be dragged by, in one group that fades up
          under the pointer: the roll ring behind, then every axis ring's far
          half and every near half — so the three interleave by depth rather
          than by the order they happen to be listed in — and the far end of
          each axis, drawn hollow as every navigation gizmo draws the direction
          it is not being looked at from. */}
      <g
        className="transition-opacity duration-150 ease-[cubic-bezier(0.16,1,0.3,1)]"
        opacity={reached ? 1 : 0}
      >
        <circle
          cx={CENTRE}
          cy={CENTRE}
          r={ROLL_RING}
          fill="none"
          stroke="var(--color-ink-faint)"
          strokeOpacity={lit({ kind: "roll" }) ? 0.4 : 0.12}
          strokeWidth={lit({ kind: "roll" }) ? 2.5 : 1.25}
        />
        {AXES.map((axis, index) => (
          <path
            key={`far-${axis.name}`}
            d={arc(faded.rings[index], false)}
            fill="none"
            stroke={axis.color}
            strokeOpacity={lit({ kind: "ring", axis: index }) ? 0.4 : 0.14}
            strokeWidth={lit({ kind: "ring", axis: index }) ? 2.5 : 1.25}
            strokeLinecap="round"
          />
        ))}
        {AXES.map((axis, index) => (
          <path
            key={`near-${axis.name}`}
            data-handle={`ring-${index}`}
            d={arc(faded.rings[index], true)}
            fill="none"
            stroke={axis.color}
            strokeOpacity={lit({ kind: "ring", axis: index }) ? 0.95 : 0.42}
            strokeWidth={lit({ kind: "ring", axis: index }) ? 2.5 : 1.25}
            strokeLinecap="round"
          />
        ))}
        {!guided && AXES.map((axis, index) => (
          <circle
            key={`back-${axis.name}`}
            cx={2 * CENTRE - faded.arms[index].x}
            cy={2 * CENTRE - faded.arms[index].y}
            r={lit({ kind: "ball", axis: index, sign: -1 }) ? 4.5 : 3.5}
            fill="var(--color-sunken)"
            stroke={axis.color}
            strokeOpacity={lit({ kind: "ball", axis: index, sign: -1 }) ? 1 : 0.7}
            strokeWidth={1.5}
          />
        ))}
      </g>
      {guided &&
        order.map(({ axis, arm, index }) =>
          lit({ kind: "ball", axis: index, sign: 1 }) && arm.planar > HEAD_ON ? (
            <line
              key={`guide-${axis.name}`}
              data-guide={index}
              x1={CENTRE - ROLL_RING * arm.unitX}
              y1={CENTRE - ROLL_RING * arm.unitY}
              x2={CENTRE + ROLL_RING * arm.unitX}
              y2={CENTRE + ROLL_RING * arm.unitY}
              stroke={axis.color}
              strokeOpacity={0.55}
              strokeWidth={1.5}
              strokeDasharray="3 3"
              strokeLinecap="round"
            />
          ) : null,
        )}
      {order.map(({ axis, arm, index }) => {
        const head = arm.planar > HEAD_ON;
        // Seen end on, an axis is the crystallographer's symbol -- a dot in a
        // ring coming out of the page, a cross in one going into it -- and its
        // letter moves to the side the other two arms leave free.
        const away = headOnLabel(arms, index);
        // Beside an end-on symbol an arm meets its ring: the colour starts on the ring itself, so the two join, and
        // the pale halo under it stops short of the ring, so it never paints a break across it (user, 2026-11-05:
        // "make the axis connect proprly despite having the dot").
        const endOn = arms.some((each) => each.planar <= HEAD_ON);
        const start = endOn ? END_ON_RING : 0;
        const near = lit({ kind: "ball", axis: index, sign: 1 });
        const bold = guided && near;
        const halo = bold ? 6.5 : 4.25;
        const haloStart = endOn ? END_ON_RING + 1 + halo / 2 : 0;
        const other = guided && !near && AXES.some((_, each) => lit({ kind: "ball", axis: each, sign: 1 }));
        const fullLength = bold ? 9 : 7;
        const length = Math.min(fullLength, HEAD_SHARE * REACH * arm.planar);
        const width = ((bold ? 5 : 3.5) * length) / fullLength;
        const tipX = arm.x - length * arm.unitX;
        const tipY = arm.y - length * arm.unitY;
        const sideX = width * -arm.unitY;
        const sideY = width * arm.unitX;
        const depthOpacity = 0.62 + (0.38 * (arm.depth + 1)) / 2;
        return (
          <g key={axis.name} opacity={bold ? 1 : other ? 0.3 : head ? depthOpacity : 1}>
            {head && (
              <>
                <line
                  x1={CENTRE + haloStart * arm.unitX}
                  y1={CENTRE + haloStart * arm.unitY}
                  x2={tipX}
                  y2={tipY}
                  stroke={axis.edge}
                  strokeOpacity={0.72}
                  strokeWidth={halo}
                  strokeLinecap="round"
                />
                <line
                  x1={CENTRE + start * arm.unitX}
                  y1={CENTRE + start * arm.unitY}
                  x2={tipX}
                  y2={tipY}
                  stroke={axis.color}
                  strokeWidth={bold ? 4 : 2.5}
                  strokeLinecap="round"
                />
              </>
            )}
            {head ? (
              <polygon
                data-handle={`ball-${index}`}
                points={`${arm.x},${arm.y} ${tipX + sideX},${tipY + sideY} ${tipX - sideX},${tipY - sideY}`}
                fill="none"
                stroke={axis.color}
                strokeWidth={near ? 2 : 1.5}
                strokeLinejoin="round"
              />
            ) : (
              <g data-handle={`ball-${index}`} data-facing={arm.depth >= 0 ? "out" : "in"}>
                <circle cx={arm.x} cy={arm.y} r={END_ON_RING} fill="none" stroke={axis.color} strokeWidth={near ? 2 : 1.5} />
                {arm.depth >= 0 ? (
                  <circle cx={arm.x} cy={arm.y} r={1.6} fill={axis.color} />
                ) : (
                  <path
                    d={`M${arm.x - 2.8} ${arm.y - 2.8}L${arm.x + 2.8} ${arm.y + 2.8}M${arm.x - 2.8} ${arm.y + 2.8}L${arm.x + 2.8} ${arm.y - 2.8}`}
                    stroke={axis.color}
                    strokeWidth={1.5}
                    strokeLinecap="round"
                  />
                )}
              </g>
            )}
            <text
              x={head ? arm.x + 9 * arm.unitX : arm.x + 13 * away.x}
              y={(head ? arm.y + 9 * arm.unitY : arm.y + 13 * away.y) + 4}
              fill={axis.color}
              fontFamily="ui-sans-serif, system-ui, sans-serif"
              fontSize={labelSize}
              fontWeight={weight}
              paintOrder="stroke"
              stroke={axis.edge}
              strokeOpacity={0.8}
              strokeWidth={labelSize / 4}
              strokeLinejoin="round"
              textAnchor="middle"
            >
              {names?.[index] ?? axis.name}
            </text>
            {armControls?.(index, arm)}
          </g>
        );
      })}
      {hub && (
        <circle
          cx={CENTRE}
          cy={CENTRE}
          r={lit({ kind: "hub" }) ? 5.5 : 4.5}
          fill="var(--color-raised)"
          stroke="var(--color-ink-muted)"
          strokeOpacity={lit({ kind: "hub" }) ? 0.9 : 0.55}
          strokeWidth={1.5}
        />
      )}
      {/* How far the drag has gone so far, and only while it is going: a
          number nobody has to let go of the drag to read. */}
      {readout && (
        <text
          x={CENTRE}
          y={10}
          fill="var(--color-ink)"
          fontFamily="ui-monospace, SFMono-Regular, monospace"
          fontSize={11}
          fontWeight={Math.min(weight, 600)}
          paintOrder="stroke"
          stroke="var(--color-ink-faint)"
          strokeOpacity={0.9}
          strokeWidth={3}
          strokeLinejoin="round"
          textAnchor="middle"
        >
          {readout}
        </text>
      )}
    </svg>
  );
}

/** The radius of the ring an axis seen end on is drawn as, in `BOX` units. */
const END_ON_RING = 5.5;

/**
 * Which way an end-on axis's letter stands from its symbol: away from where
 * the other two arms point, so it never sits on one of them.
 */
function headOnLabel(arms: readonly Arm[], index: number): { x: number; y: number } {
  let x = 0;
  let y = 0;
  arms.forEach((arm, other) => {
    if (other === index) return;
    x += arm.unitX;
    y += arm.unitY;
  });
  const length = Math.hypot(x, y);
  return length > 1e-6 ? { x: -x / length, y: -y / length } : { x: 0.7071, y: 0.7071 };
}
