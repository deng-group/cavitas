import type { CSSProperties, ReactElement, ReactNode } from "react";

type TooltipSide = "top" | "right" | "bottom" | "bottom-end" | "left";

interface TooltipProps {
  id?: string;
  children: ReactNode;
  open: boolean;
  side?: TooltipSide;
  style?: CSSProperties;
  className?: string;
}

const TRANSFORMS: Record<TooltipSide, { open: string; closed: string }> = {
  top: {
    open: "translate(-50%, calc(-100% - 8px))",
    closed: "translate(-50%, calc(-100% - 4px))",
  },
  right: {
    open: "translate(8px, -50%)",
    closed: "translate(4px, -50%)",
  },
  bottom: {
    open: "translate(-50%, 8px)",
    closed: "translate(-50%, 4px)",
  },
  // Below the trigger with its right edge on the trigger's: for a trigger at a
  // container's right edge, whose words would be cut off by it centred.
  "bottom-end": {
    open: "translate(0, 8px)",
    closed: "translate(0, 4px)",
  },
  left: {
    open: "translate(calc(-100% - 8px), -50%)",
    closed: "translate(calc(-100% - 4px), -50%)",
  },
};

/**
 * A controlled tooltip for controls whose trigger cannot wrap ordinary HTML,
 * such as an SVG handle. Position it at the trigger's anchor point inside any
 * positioned parent; the tooltip supplies the shared surface, type, and motion.
 */
export function Tooltip({
  id,
  children,
  open,
  side = "top",
  style,
  className = "",
}: TooltipProps): ReactElement {
  const transform = TRANSFORMS[side];

  return (
    <span
      id={id}
      role="tooltip"
      aria-hidden={!open}
      className={`glass pointer-events-none absolute z-[var(--z-popover)] whitespace-nowrap rounded-full px-2 py-1 text-[11px] leading-none text-ink transition-[opacity,transform] duration-[var(--dur-fast)] ease-[var(--ease)] ${className}`}
      style={{
        ...style,
        opacity: open ? 1 : 0,
        transform: open ? transform.open : transform.closed,
      }}
    >
      {children}
    </span>
  );
}
