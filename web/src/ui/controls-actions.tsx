

import { useState, type ReactNode, type Ref } from "react";

import { Tooltip } from "./Tooltip";

/**
 * Three button weights, all pills.
 *
 * `solid` is the single piece of punctuation on a surface — the action that
 * leaves a file behind. `outline` is a hairline pill for an action that is worth
 * finding but not worth shouting: a lone full-width command has nothing beside
 * it to give it an edge, so it draws its own. `quiet` carries nothing at all and
 * relies on a whisper of black under the pointer, which keeps a row of them from
 * reading as a toolbar.
 */
export function Button({
  children,
  onClick,
  variant = "quiet",
  type = "button",
  title,
  disabled,
  className = "",
}: {
  children: ReactNode;
  onClick?(): void;
  variant?: "solid" | "outline" | "quiet";
  type?: "button" | "submit";
  title?: string;
  disabled?: boolean;
  className?: string;
}) {
  const skin = {
    solid: "bg-ink-strong text-surface hover:bg-ink-strong-hover",
    outline: "border border-line text-ink hover:bg-whisper",
    quiet: "text-ink-muted hover:bg-whisper hover:text-ink",
  }[variant];
  return (
    <button
      type={type}
      aria-description={title}
      disabled={disabled}
      onClick={onClick}
      className={`text-button inline-flex items-center justify-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.97] disabled:pointer-events-none disabled:opacity-35 ${skin} ${className}`}
    >
      {children}
    </button>
  );
}

/** Where a drawn tooltip is pinned to its button, for each side it opens on. */
const TOOLTIP_ANCHORS = {
  left: { left: 0, top: "50%" },
  right: { left: "100%", top: "50%" },
  bottom: { left: "50%", top: "100%" },
} as const;

export function IconButton({
  children,
  onClick,
  title,
  active,
  disabled,
  expanded,
  controls,
  hasPopup,
  buttonRef,
  size = 28,
  width,
  tooltip,
  className = "",
}: {
  children: ReactNode;
  onClick?(): void;
  title: string;
  active?: boolean;
  disabled?: boolean;
  expanded?: boolean;
  controls?: string;
  hasPopup?: "dialog" | "menu";
  buttonRef?: Ref<HTMLButtonElement>;
  size?: number;
  /** Wider than tall, for the one button that carries a reading rather than a glyph. */
  width?: number | string;
  /**
   * Say the title in a drawn tooltip on this side. Without one the title is the
   * button's accessible name only: the browser's own tooltip is never shown
   * (`spec/panel/tooltips.md`).
   */
  tooltip?: "left" | "right" | "bottom";
  className?: string;
}) {
  const [hovered, setHovered] = useState(false);
  return (
    <button
      ref={buttonRef}
      type="button"
      aria-label={title}
      aria-pressed={active}
      aria-expanded={expanded}
      aria-controls={controls}
      aria-haspopup={hasPopup}
      data-active={active}
      disabled={disabled}
      onClick={onClick}
      onPointerEnter={tooltip && (() => setHovered(true))}
      onPointerLeave={tooltip && (() => setHovered(false))}
      style={{ height: size, width: width ?? size, ["--size" as string]: `${size}px` }}
      className={`icon-btn ${tooltip ? "relative" : ""} ${className}`}
    >
      {children}
      {tooltip && (
        <Tooltip open={hovered} side={tooltip} style={TOOLTIP_ANCHORS[tooltip]}>
          {title}
        </Tooltip>
      )}
    </button>
  );
}

/**
 * A small state chip, in the only two weights this interface has.
 *
 * Colour in this panel means one thing — which cavity a swatch belongs to — so a
 * chip that borrowed a pastel for a state competed with the swatch two
 * millimetres to its left and read as a third cavity colour. The chips are
 * monochrome instead, and their weight carries the meaning: a filled black pill
 * for the state worth spotting, a hairline outline for one merely worth knowing.
 */
export function Badge({
  tone,
  children,
}: {
  tone: "solid" | "outline";
  children: ReactNode;
}) {
  const skin =
    tone === "solid"
      ? "bg-ink-strong text-surface"
      : "border border-line text-ink-faint";
  return (
    <span
      className={`shrink-0 rounded-full px-2 py-[1px] text-[10px] leading-[15px] font-medium ${skin}`}
    >
      {children}
    </span>
  );
}