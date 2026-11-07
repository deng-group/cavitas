import { ArrowRightToLine, ChevronRight, CloudDownload, Grid3x3, Move, Scissors, SquareStack } from "lucide-react";
import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { portalHost, useRuntime } from "../state/runtime";
import { frameCount, frameLabel } from "../state/frame-list";
import { usePlayback } from "../state/playback";
import { useScene } from "../state/store";
import { contextAllowed } from "../document/context";
import { paneHasGaps, usePane } from "../shell/pane";
import { Appearing } from "../ui/Appearing";
import type { Settings } from "../types";

/** A whole number bare, anything else to two places. */
const coordinate = (value: number): string =>
  Number.isInteger(value) ? String(value) : value.toFixed(2);

/** The cut plane, as the Repeat fold and the effects list name it. */
export function cutName(settings: Pick<Settings, "cut">): string {
  const cut = settings.cut;
  if (!cut) return "Off";
  return `(${cut.hkl.map(coordinate).join(" ")}) at ${cut.distance.toFixed(2)} Å`;
}

/** Whether the lattice box is anything but the stored cell's own. */
function boxChanged({ window }: Pick<Settings, "window">): boolean {
  return window.tolerance !== 1 || window.guests.length > 0 || [...window.origin, ...window.offset].some((value) => value !== 0);
}

/** What a setting is doing to the picture, and a page that changes it. */
export type SettingEffect = "cut" | "box" | "context";

/**
 * The settings that make the picture other than the plain cell, each with
 * the line that says so (`spec/panel/effects-badge.md`), null when it is not.
 */
export function settingEffects(
  settings: Pick<Settings, "cut" | "window" | "showPeriodicContext">,
  contextAllowed = true,
): Record<SettingEffect, string | null> {
  return {
    cut: settings.cut ? `Cut plane ${cutName(settings)}` : null,
    box: boxChanged(settings) ? "Lattice box changed" : null,
    // A single frame draws no periodic context whatever the setting says (`document/context.ts`).
    context: settings.showPeriodicContext && contextAllowed ? "Periodic context on" : null,
  };
}

/** How far the list keeps from the window's edges, and below the badge. */
const LIST_MARGIN = 8;
const LIST_DROP = 6;
/** How long the list waits for the pointer to cross from the badge to it, or back. */
const LINGER_MS = 150;

type Line = { key: string; icon: typeof Scissors; said: string; open?: () => void };

/**
 * One badge for everything imposed on the picture: an interpolated frame, a
 * fetched frame drawn from its preview, a cut plane, a moved lattice box,
 * periodic context. Hovering it lists them; a line with a page opens it. It
 * takes the corner row's slot past the panel's own buttons, and the square
 * stack the interpolated frame always had.
 *
 * The list is put at the page's root (`portalHost`) and placed on the window,
 * so the panel it opens from neither clips it nor covers it.
 */
export function EffectsBadge({ floating }: { floating: boolean }) {
  const runtime = useRuntime();
  const settings = useScene((state) => state.settings);
  const allowed = useScene((state) => contextAllowed(state.document));
  const { patch, openCut, openBox, openFold, setTab } = useScene((state) => state);
  const fill = usePane((state) => state.between);
  const ended = usePane((state) => state.ended);
  const preview = usePlayback((state) => state.preview);
  const buffering = usePlayback((state) => state.buffering && !state.fromStore);
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [box, setBox] = useState<{ top: number; right: number; maxWidth: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const linger = useRef(0);
  if (!settings.showChrome) return null;

  const said = settingEffects(settings, allowed);
  const filled = fill && paneHasGaps(runtime)
    ? fill.drawn
      ? `Interpolated frame ${frameLabel(fill.from, runtime)}–${frameLabel(fill.to, runtime)}, not computed`
      : `Holding ${frameLabel(fill.from, runtime)} until ${frameLabel(fill.to, runtime)}, not computed`
    : null;
  const opening = (open: () => void) => () => {
    if (!settings.panelOpen) patch({ panelOpen: true });
    open();
    setHovered(false);
    setPinned(false);
  };
  const lines: Line[] = [
    ...(filled ? [{ key: "fill", icon: SquareStack, said: filled }] : []),
    // A run shorter than the rail, past its end under Leading (`spec/split/playhead.md`).
    ...(ended
      ? [{ key: "ended", icon: ArrowRightToLine, said: `Ended at ${frameLabel(frameCount(runtime) - 1, runtime) || String(frameCount(runtime) - 1).padStart(2, "0")}, holding the last frame` }]
      : []),
    // Waiting on frames has its own ring (`BufferingBadge`, `Buffering.tsx`); the list names a preview only.
    ...(preview && !buffering ? [{ key: "preview", icon: CloudDownload, said: "Preview, data arriving" }] : []),
    ...(said.cut ? [{ key: "cut", icon: Scissors, said: said.cut, open: opening(openCut) }] : []),
    ...(said.box ? [{ key: "box", icon: Move, said: said.box, open: opening(openBox) }] : []),
    ...(said.context
      ? [{
          key: "context",
          icon: Grid3x3,
          said: said.context,
          open: opening(() => {
            openFold("structure.neighbours");
            openFold("structure.periodic-context");
            setTab("structure");
          }),
        }]
      : []),
  ];
  const listed = (hovered || pinned) && lines.length > 0 && box !== null;
  const place = () => {
    const rect = button.current?.getBoundingClientRect();
    if (!rect) return;
    setBox({
      top: rect.bottom + LIST_DROP,
      right: Math.max(LIST_MARGIN, window.innerWidth - rect.right),
      maxWidth: Math.max(120, rect.right - LIST_MARGIN),
    });
  };
  const enter = () => {
    window.clearTimeout(linger.current);
    if (!hovered) place();
    setHovered(true);
  };
  const leave = () => {
    window.clearTimeout(linger.current);
    linger.current = window.setTimeout(() => setHovered(false), LINGER_MS);
  };

  return (
    <Appearing shown={lines.length > 0}>
      <button
        ref={button}
        type="button"
        aria-label={`Imposed on this picture: ${lines.map((line) => line.said).join("; ")}`}
        aria-expanded={listed}
        onPointerEnter={enter}
        onPointerLeave={leave}
        onClick={() => {
          place();
          setPinned((was) => !was);
        }}
        style={{ height: 36, width: 36 }}
        className={`icon-btn effects-badge ${floating ? "glass" : ""}`}
      >
        <SquareStack size={16} strokeWidth={1.75} aria-hidden />
      </button>
      {createPortal(
        <div
          role="list"
          aria-hidden={!listed}
          onPointerEnter={enter}
          onPointerLeave={leave}
          className="effects-list effects-card"
          style={{
            top: box?.top ?? 0,
            right: box?.right ?? 0,
            maxWidth: box?.maxWidth,
            opacity: listed ? 1 : 0,
            transform: listed ? "translateY(0)" : "translateY(-4px)",
            pointerEvents: listed ? "auto" : "none",
            visibility: box ? "visible" : "hidden",
          }}
        >
          {lines.map(({ key, icon: Icon, said: line, open }) => {
            const content = (
              <>
                <Icon size={12} strokeWidth={2} className="shrink-0 text-ink-muted" aria-hidden />
                <span className="min-w-0 flex-1">{line}</span>
              </>
            );
            return open ? (
              <button key={key} type="button" role="listitem" onClick={open} className={`effects-line effects-line-${key} effects-line-opens`}>
                {content}
                <ChevronRight size={12} strokeWidth={2} className="shrink-0 text-ink-faint" aria-hidden />
              </button>
            ) : (
              <div key={key} role="listitem" className={`effects-line effects-line-${key}`}>
                {content}
              </div>
            );
          })}
        </div>,
        portalHost(runtime),
      )}
    </Appearing>
  );
}
