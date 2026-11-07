import { createPortal } from "react-dom";
import { useId } from "react";
import { Play, Settings, Square } from "lucide-react";
import { IconButton } from "../ui/controls";
import { usePopover } from "../ui/usePopover";
import { WindowButton } from "../panels/WindowButton";
import { FrameRate } from "../panels/PlaybackControls";
import { playable, togglePlay } from "../state/frame-list";
import { usePlayback } from "../state/playback";
import { relink } from "../sync/split";
import { CAMERA_CHANNELS, type CameraChannel, type Distribution } from "./protocol";
import { gridsFor } from "./layout";
import { currentGrid, useShell } from "./store";
import { portalHost, windowRuntime } from "../state/runtime";

/** The page's own scene: the split's playhead, or a lone viewer's. */
const runtime = () => windowRuntime();

/** The two ways a series of frames is spread across the groups (`spec/split/playhead.md`). */
const DISTRIBUTIONS: [Distribution, string, string][] = [
  ["leading", "Leading", "Frame i at i; a shorter run holds its last frame"],
  ["normalize", "Normalize", "Every run spread over the whole rail"],
];

const CHANNEL_NAMES: Record<CameraChannel, string> = {
  rotation: "Rotation",
  pan: "Pan",
  zoom: "Zoom",
};

/**
 * What a split page shows, how it lays it out and what its cameras share, under
 * one button at the end of the page's row.
 *
 * Which scenes are on the page is decided in Python; this only draws some of
 * them and puts the others away, loaded, so drawing one again is instant and
 * finds it as it was left. The arrangement offers every grid that holds the
 * panes drawn with no row or column to spare. The link is the page's too: it
 * carries the same channels between every pane, and none carries no link.
 *
 * What the row has put away for want of room is carried here too, first in
 * the popover, so it is one press further off rather than gone: the transport
 * once the row has folded it, and the window's control before it.
 */
export function SplitSettings({ floating }: { floating: boolean }) {
  const popover = usePopover(272);
  const id = useId();
  const panes = useShell((state) => state.panes);
  const shown = useShell((state) => state.shown);
  const channels = useShell((state) => state.channels);
  const show = useShell((state) => state.show);
  const arrange = useShell((state) => state.arrange);
  const chosen = useShell((state) => state.grid);
  const layout = useShell((state) => state.layout);
  const grid = currentGrid({ grid: chosen, shown, layout });
  const drawn = shown.filter(Boolean).length;
  const grids = gridsFor(drawn);
  const folded = useShell((state) => state.folded);
  const playing = usePlayback((state) => state.playing);
  const workspace = useShell((state) => state.workspace);

  // A Workspace's card is the window's, and stands only once there are two groups to spread frames across.
  if (workspace && workspace.groups < 2) return null;
  const label = workspace ? "Frames and links" : "Panes and camera link";

  const toggleChannel = (channel: CameraChannel) => {
    if (workspace) {
      workspace.set({ link: { [channel]: !channels.includes(channel) } });
      return;
    }
    const next = channels.includes(channel)
      ? channels.filter((value) => value !== channel)
      : CAMERA_CHANNELS.filter(
          (value) => value === channel || channels.includes(value),
        );
    useShell.getState().setChannels(next);
    relink();
  };

  return (
    <>
      <IconButton
        title={label}
        onClick={popover.toggle}
        active={popover.box !== null}
        expanded={popover.box !== null}
        controls={id}
        hasPopup="dialog"
        buttonRef={popover.button}
        size={36}
        className={`split-settings ${floating ? "glass" : ""}`}
      >
        <Settings size={16} strokeWidth={1.75} aria-hidden />
      </IconButton>
      {popover.box &&
        createPortal(
          <div
            ref={popover.popover}
            id={id}
            role="dialog"
            aria-label={label}
            className="playback-rate-popover split-settings-popover"
            style={popover.box}
          >
            {folded >= 3 && playable(runtime()) && (
              <div className="grid gap-2">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[11px] text-ink-muted">Playback</span>
                  <IconButton
                    title={playing ? "Stop playback (space)" : "Play frames (space)"}
                    onClick={() => togglePlay(runtime())}
                    active={playing}
                    size={28}
                  >
                    {playing ? (
                      <Square size={12} strokeWidth={2} fill="currentColor" aria-hidden />
                    ) : (
                      <Play size={14} strokeWidth={2} fill="currentColor" aria-hidden />
                    )}
                  </IconButton>
                </div>
                <FrameRate />
              </div>
            )}
            {folded >= 2 && (
              <div className="flex items-center justify-between gap-3">
                <span className="text-[11px] text-ink-muted">Window</span>
                <WindowButton className="" floating={false} />
              </div>
            )}
            {workspace && (
              <div className="grid gap-2">
                <span className="text-[11px] text-ink-muted">Frames</span>
                <div className="rate-presets" role="radiogroup" aria-label="How frames are spread across the groups">
                  {DISTRIBUTIONS.map(([value, name, hint]) => (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-description={hint}
                      aria-checked={workspace.distribution === value}
                      onClick={() => workspace.set({ distribution: value })}
                      className="rate-preset"
                    >
                      {name}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {!workspace && panes.length > 1 && (
              <div className="grid gap-2">
                <span className="text-[11px] text-ink-muted">Panes</span>
                <div
                  className="rate-presets flex-wrap"
                  role="group"
                  aria-label="Panes shown"
                >
                  {panes.map((pane, index) => (
                    <button
                      key={index}
                      type="button"
                      role="checkbox"
                      aria-checked={shown[index]}
                      disabled={shown[index] && drawn === 1}
                      onClick={() => show(index, !shown[index])}
                      className="rate-preset"
                    >
                      {pane.title}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {!workspace && grids.length > 1 && (
              <div className="grid gap-2">
                <span className="text-[11px] text-ink-muted">Arrangement</span>
                <div className="rate-presets" role="radiogroup" aria-label="Rows by columns">
                  {grids.map((option) => (
                    <button
                      key={`${option.rows}x${option.columns}`}
                      type="button"
                      role="radio"
                      aria-checked={grid?.rows === option.rows && grid.columns === option.columns}
                      aria-label={`${option.rows} ${option.rows === 1 ? "row" : "rows"}, ${option.columns} ${option.columns === 1 ? "column" : "columns"}`}
                      onClick={() => arrange(option)}
                      className="rate-preset"
                    >
                      {option.rows}×{option.columns}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div className="grid gap-2">
              <span className="text-[11px] text-ink-muted">{workspace ? "Link" : "Camera link"}</span>
              <div
                className="rate-presets"
                role="group"
                aria-label={workspace ? "What the groups share" : "What the camera link carries"}
              >
                {CAMERA_CHANNELS.map((channel) => (
                  <button
                    key={channel}
                    type="button"
                    role="checkbox"
                    aria-checked={channels.includes(channel)}
                    onClick={() => toggleChannel(channel)}
                    className="rate-preset"
                  >
                    {CHANNEL_NAMES[channel]}
                  </button>
                ))}
                {workspace && (
                  <button
                    type="button"
                    role="checkbox"
                    aria-description="Off, the focused group keeps the rail and every other group holds its frame"
                    aria-checked={workspace.link.playhead}
                    onClick={() => workspace.set({ link: { playhead: !workspace.link.playhead } })}
                    className="rate-preset"
                  >
                    Playhead
                  </button>
                )}
              </div>
            </div>
          </div>,
          // A Workspace lives in a shadow root, and its card is styled only inside it.
          workspace ? portalHost(runtime()) : document.body,
        )}
    </>
  );
}

/** The end of a split page's row: the window's control, then the page's settings. */
export function ShellControls({ floating }: { floating: boolean }) {
  // The app's window is the Workspace's host's: it has no synchronized window or full screen of its own here.
  const workspace = useShell((state) => state.workspace !== null);
  return (
    <>
      {!workspace && <WindowButton className="window-toggle" floating={floating} />}
      <SplitSettings floating={floating} />
    </>
  );
}
