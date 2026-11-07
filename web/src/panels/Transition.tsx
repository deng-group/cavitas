import { useRuntime } from "../state/runtime";
import { usePlayback, hasPlayback, stepBetween } from "../state/playback";
import { hasSelection, useSelection } from "../state/selection";
import { useScene } from "../state/store";
import { motionWanted } from "../viewer/blend";
import { Note, Row, Segmented } from "../ui/controls";
import { Fold } from "../ui/Fold";
import { FIELDS } from "../ui/FieldGroup";
import { NumberField } from "../ui/NumberField";
import type { PlaybackPath, TransitionMode } from "../types";

/**
 * How a step from one structure to the next is drawn.
 *
 * It is its own fold rather than a section inside `Playback`, because a set has
 * steps and no playback at all: stepping the list from one member to the next
 * is the same operation over the same two structures as stepping a sequence
 * from one frame to the next, and one control serves both.
 *
 * **A morph is a difference made visible, never a path.** The atoms the two
 * structures agree are the same one slide; the rest fade. Nothing is drawn
 * travelling that both structures do not assert, which is why a guest that
 * changed cavity fades out where it was and in where it is rather than flying
 * through a wall — and why a step whose correspondence could not be found cuts
 * and says so instead of inventing one.
 *
 * **A playing sequence is the one exception, and it is a different object.**
 * A morph joins two structures that say nothing about the motion between them.
 * A sequence's frames are samples of one continuous motion on a time base the
 * sequence itself carries, and there the chord is not the absence of a claim —
 * it asserts that velocity jumps at every sample. So a sequence is drawn as one
 * curve through its frames — by the clock, by a hand dragging the playhead
 * rail, and by the settle back onto a frame when that hand lets go — and the
 * curve still passes through every frame exactly. `Sequence · Straight` gives
 * the chord back.
 *
 * The closed fold carries a value and never a description, the way every fold
 * in this panel does: `600 ms`, or `cut`.
 */
export const DURATION_RANGE = { min: 60, max: 2000 } as const;

export function Transition() {
  const runtime = useRuntime();
  // The three fields this fold reads, rather than the whole settings object: a
  // panel that subscribes to `settings` re-renders on every setting anywhere,
  // and this one is already re-rendered at the playback rate by the index below.
  const transition = useScene((state) => state.settings.transition);
  const duration = useScene((state) => state.settings.transitionDuration);
  const playbackPath = useScene((state) => state.settings.playbackPath);
  const patch = useScene((state) => state.patch);

  if (!hasPlayback(runtime) && !hasSelection(runtime)) return null;

  const morphing = transition === "morph";
  const reduced = !motionWanted();
  const sequenced = hasPlayback(runtime);

  return (
    <Fold
      id="scene.transition"
      title="Transition"
      value={reduced ? "cut" : morphing ? `${duration} ms` : "cut"}
    >
      <Row settingKey="transition" label="Step" hint="How a step from one frame or member to the next is drawn">
        <Segmented<TransitionMode>
          value={transition}
          options={[
            {
              value: "morph",
              label: "Morph",
              title: "Slide what is the same, fade what is new, fade out what is gone",
            },
            { value: "cut", label: "Cut", title: "Swap the scene outright" },
          ]}
          onChange={(transition) => patch({ transition })}
          ariaLabel="How a step is drawn"
        />
      </Row>

      {morphing && (
        <Row settingKey="transitionDuration">
          <div className={FIELDS}>
            <NumberField
              value={duration}
              onChange={(transitionDuration) => patch({ transitionDuration })}
              min={DURATION_RANGE.min}
              max={DURATION_RANGE.max}
              decimals={0}
              ariaLabel="Transition duration in milliseconds"
            />
          </div>
        </Row>
      )}

      {morphing && sequenced && (
        <Row settingKey="playbackPath"
          label="Sequence"
          hint="What path a sequence takes between its frames, played or dragged on the rail. A step taken by hand is unaffected."
        >
          <Segmented<PlaybackPath>
            value={playbackPath}
            options={[
              {
                value: "curve",
                label: "Curve",
                title:
                  "One cubic through the frames on either side, so the motion does not corner at every frame",
              },
              {
                value: "straight",
                label: "Straight",
                title: "The chord from each frame to the next",
              },
            ]}
            onChange={(playbackPath) => patch({ playbackPath })}
            ariaLabel="What path a sequence takes between its frames"
          />
        </Row>
      )}

      <Row label="Last step" hint="What the step onto this frame did">
        <LastStep sequenced={sequenced} />
      </Row>

      {reduced && (
        <Note>
          This system asks for reduced motion, so every step cuts. The frames themselves are data
          and playback keeps them; what is dropped is the motion drawn between them.
        </Note>
      )}
    </Fold>
  );
}

/**
 * What the step just taken actually did. `given` says the site list already
 * said which atom is which; `matched` says a correspondence was inferred,
 * which is a claim and is therefore named.
 *
 * It is a component of its own so that the playhead reaches this one line
 * rather than the fold around it. The index changes up to sixty times a
 * second while a sequence plays, and everything above -- two segmented
 * controls, a number field, a fold header -- is unchanged by it.
 *
 * A sequence knows every gap in advance, because Python matched them all when
 * it built the frames. A set does not: its members are whatever a filter
 * returned, so a member step is decided as it is taken and only the one just
 * taken can be named. Both end up in this row, because to a reader they are
 * the same fact.
 */
function LastStep({ sequenced }: { sequenced: boolean }) {
  const runtime = useRuntime();
  const index = usePlayback((state) => state.index);
  const member = useSelection((state) => state.lastStep);
  const last = sequenced ? (index > 0 ? stepBetween(index - 1, index, runtime) : null) : member?.step ?? null;
  const gap = sequenced ? `${index - 1} → ${index}` : `${member?.from} → ${member?.to}`;
  return (
    <span data-step={last ? last.rung : "none"} className="font-mono text-xs tabular-nums text-ink-muted">
      {last ? `${gap} · ${last.describe}` : "—"}
    </span>
  );
}
