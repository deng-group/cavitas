import { portalHost, useRuntime } from "../state/runtime";
import { useId, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Play, Square } from "lucide-react";
import { FPS_RANGE, usePlayback } from "../state/playback";
import { togglePlay, usePlayhead } from "../state/frame-list";
import { IconButton } from "../ui/controls";
import { NumberField } from "../ui/NumberField";
import { usePopover } from "../ui/usePopover";

/**
 * The rates worth a press.
 *
 * A reaction path is read at about one frame a second and a trajectory at
 * three; between them is where every rate anybody actually chooses lies. They
 * are offered as four presses rather than as a groove to hunt along, and the
 * field beside them takes anything else.
 */
const RATE_PRESETS = [0.5, 1, 1.5, 3];

/**
 * The transport, in the list's own control row.
 *
 * Two things, and never more: the transport capsule and the list's arrows.
 * Play and the rate are one control rather than two, split by a hairline — the
 * verb on the left and a caret on the right that drops the rate under it. They
 * are the same subject, so they are one capsule; and because the rate is no
 * longer a control that arrives with the clock, it can be set before pressing
 * play rather than only after, which is when anybody actually wants it. There
 * is no
 * scrub bar here — the rail down the left edge of the window is the scrub, in
 * both states and at all times, and a second track saying the same thing in a
 * second orientation was the thing this row was carrying that it should not.
 *
 * The arrows are handed in rather than owned, because they are the list's verb
 * and this is where they stand: after the capsule, disabled while the clock
 * runs — since a step taken by hand against a clock is a press the clock takes
 * back — and never removed. A control that leaves takes its neighbours' places
 * with it, and this row is a set of landmarks before it is a set of buttons.
 *
 * The rate carries its own value rather than a gauge glyph, because the reading
 * is the reason to look at it, and an icon that opens a popover to say "12" is
 * a press spent on a number that had room to be printed.
 */
export function PlaybackControls({
  floating,
  children,
}: {
  floating: boolean;
  children?: ReactNode;
}) {
  const runtime = useRuntime();
  const { count } = usePlayhead();
  const playing = usePlayback((state) => state.playing);
  const fps = usePlayback((state) => state.fps);
  const rate = usePopover();
  const rateBox = rate.box;
  const rateId = useId();

  const skin = floating ? "glass" : "";

  if (count < 2) return <>{children}</>;

  return (
    <div className="playback-controls" data-playing={playing}>
      {/* One capsule, split by a hairline: the verb and the rate it runs at.
          The caret is narrower than the verb because it is the smaller of the
          two things — a way in to one setting, not a second button of equal
          standing — and it is drawn whether or not the frames are running. */}
      <div className={`playback-split ${skin}`} data-open={rateBox !== null}>
        <IconButton
          title={playing ? "Stop playback (space)" : "Play frames (space)"}
          onClick={() => togglePlay(runtime)}
          active={playing}
          size={36}
          width="auto"
        >
          {/* Both glyphs, stacked and cross-faded: the button does not change
              what it is, only which of its two states it is in, and a glyph that
              is replaced outright reads as a different button arriving. */}
          <span className="playback-glyph" aria-hidden>
            <Play size={16} strokeWidth={2} fill="currentColor" />
            <Square size={13} strokeWidth={2} fill="currentColor" />
          </span>
        </IconButton>

        <span className="playback-split-rule" aria-hidden />

        <IconButton
          title={`Playback rate: ${fps} fps`}
          onClick={rate.toggle}
          active={rateBox !== null}
          expanded={rateBox !== null}
          controls={rateId}
          hasPopup="dialog"
          buttonRef={rate.button}
          size={36}
          width="auto"
          className="playback-caret"
        >
          <ChevronDown size={14} strokeWidth={2} aria-hidden />
        </IconButton>
      </div>

      {children}

      {rateBox &&
        createPortal(
          <div
            ref={rate.popover}
            id={rateId}
            role="dialog"
            aria-label="Playback frame rate"
            className="playback-rate-popover"
            style={rateBox}
          >
            <FrameRate />
          </div>,
          portalHost(runtime),
        )}
    </div>
  );
}

/** The rate the frames run at: a field for any rate, and the four worth a press. */
export function FrameRate() {
  const fps = usePlayback((state) => state.fps);
  const setFps = usePlayback((state) => state.setFps);
  return (
    <>
      <div className="flex items-center justify-between gap-3">
        <span className="text-[11px] text-ink-muted">Frame rate</span>
        <NumberField
          value={fps}
          onChange={setFps}
          min={FPS_RANGE.min}
          max={FPS_RANGE.max}
          decimals={2}
          suffix="fps"
          ariaLabel="Frames a second"
          className="w-[4.75rem] py-1 pr-7 text-right text-[11px]"
        />
      </div>
      {/* The four rates a press away, and the field above for any other.
          They are four pills on the popover's own ground rather than a
          segmented track: a track is a container drawn to hold controls
          that already have a container, and at this size it reads as a
          grey slab with numbers on it. The range is enforced by the
          field's own ends; printing `0.01 fps` and `60 fps` under a groove
          described the control instead of setting it. */}
      <div className="rate-presets" role="radiogroup" aria-label="Playback frame rate">
        {RATE_PRESETS.map((preset) => (
          <button
            key={preset}
            type="button"
            role="radio"
            aria-checked={fps === preset}
            onClick={() => setFps(preset)}
            className="rate-preset"
          >
            {preset}
          </button>
        ))}
      </div>
    </>
  );
}
