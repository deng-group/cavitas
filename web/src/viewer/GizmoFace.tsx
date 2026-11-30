import { useRef, type PointerEvent as ReactPointerEvent, type ReactNode, type Ref } from "react";
import { arc, AXES, BOX, CENTRE, HEAD_ON, ROLL_RING, type Arm, type Handle, type Ring } from "./gizmo";
import { armFigure, END_ON_RING } from "./gizmo-figure";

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
        const near = lit({ kind: "ball", axis: index, sign: 1 });
        const bold = guided && near;
        const other = guided && !near && AXES.some((_, each) => lit({ kind: "ball", axis: each, sign: 1 }));
        // Every number below comes from `armFigure`, which `paintTriad` also writes onto these elements at rest.
        const figure = armFigure(arms, index, { near, bold, other });
        return (
          <g key={axis.name} data-arm={index} opacity={figure.opacity}>
            {figure.head && (
              <>
                <line
                  data-part="halo"
                  x1={figure.halo.x1}
                  y1={figure.halo.y1}
                  x2={figure.halo.x2}
                  y2={figure.halo.y2}
                  stroke={axis.edge}
                  strokeOpacity={0.72}
                  strokeWidth={figure.halo.width}
                  strokeLinecap="round"
                />
                <line
                  data-part="shaft"
                  x1={figure.shaft.x1}
                  y1={figure.shaft.y1}
                  x2={figure.shaft.x2}
                  y2={figure.shaft.y2}
                  stroke={axis.color}
                  strokeWidth={figure.shaft.width}
                  strokeLinecap="round"
                />
              </>
            )}
            {figure.head ? (
              <polygon
                data-handle={`ball-${index}`}
                data-part="head"
                points={figure.points}
                fill="none"
                stroke={axis.color}
                strokeWidth={near ? 2 : 1.5}
                strokeLinejoin="round"
              />
            ) : (
              <g data-handle={`ball-${index}`} data-facing={figure.facing}>
                <circle data-part="end" cx={arm.x} cy={arm.y} r={END_ON_RING} fill="none" stroke={axis.color} strokeWidth={near ? 2 : 1.5} />
                {figure.facing === "out" ? (
                  <circle data-part="dot" cx={arm.x} cy={arm.y} r={1.6} fill={axis.color} />
                ) : (
                  <path data-part="cross" d={figure.cross} stroke={axis.color} strokeWidth={1.5} strokeLinecap="round" />
                )}
              </g>
            )}
            <text
              data-part="label"
              x={figure.label.x}
              y={figure.label.y}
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

