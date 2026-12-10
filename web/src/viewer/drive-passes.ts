import { passAt, passTimes, type LoopDocument } from "../state/pass-loop";

/** Where a pass loop stands: how far into its pass, and which pass of the cycle. */
export interface PassClock {
  elapsed: number;
  pass: number;
}

/** What a pass loop does on every display frame, and where it starts. */
export interface PassDriving {
  loop: LoopDocument;
  count: number;
  /** The frames a second asked for: the glide takes as long as the frames take at this rate. */
  rate: () => number;
  start: PassClock;
  /** Put the playhead on a whole frame, the one the picture is drawn onward from. */
  place: (index: number) => void;
  /** Draw `phase` of the way from that frame to the next; 0 is the frame itself. */
  between: (phase: number) => void;
  /** Bring the guests and the cavity display to `value`, 0 gone, 1 whole. */
  fade: (value: number) => void;
  /** Apply what pass `pass` cycles to, at its start, while nothing of it is visible. */
  cycle: (pass: number) => void;
  /** Where the loop stands after this display frame, so a pause resumes from there. */
  remember: (clock: PassClock) => void;
  report: (achieved: number) => void;
}

/**
 * A loop played as passes, on the wall clock (`state/pass-loop.ts`, `spec/rendering/pass-loop.md`).
 *
 * The playhead is one real number a display frame, read off the pass's time: whole on the rests and the fades, and
 * through the glide eased (when asked) from the first frame to the last. The picture is drawn at that number through
 * the same `between` the constant-rate clock draws through, so the frames are crossed on the one curve
 * (`viewer/glide.ts`): its position and velocity are continuous in the playhead, and the playhead is smooth in time,
 * so the motion's velocity is continuous on screen and falls to zero at both ends of the glide. A tab returning after
 * a second or more resumes where it stood rather than jumping through what was not seen.
 */
export function drivePasses(driving: PassDriving): () => void {
  const { loop, count } = driving;
  let { elapsed, pass } = driving.start;
  let handle = 0;
  let last = performance.now();
  let shown = -1;
  let crossed = 0;
  let counted = last;
  // Faded before anything changes, so a pass's settings land where nothing of them shows.
  driving.fade(passAt(loop, count, driving.rate(), elapsed).fade);
  if (elapsed <= 0) driving.cycle(pass);

  const tick = (now: number) => {
    handle = window.requestAnimationFrame(tick);
    const step = now - last;
    last = now;
    if (step > 0 && step < 1000) elapsed += step;
    const rate = driving.rate();
    const total = passTimes(loop, count, rate).total;
    while (total > 0 && elapsed >= total) {
      elapsed -= total;
      pass += 1;
      driving.cycle(pass);
    }
    const point = passAt(loop, count, rate, elapsed);
    const whole = Math.max(0, Math.min(count - 1, Math.floor(point.position)));
    if (whole !== shown) {
      driving.place(whole);
      if (shown >= 0) crossed += 1;
      shown = whole;
    }
    driving.fade(point.fade);
    driving.between(Math.max(0, Math.min(1, point.position - whole)));
    driving.remember({ elapsed, pass });
    if (now - counted >= 1000) {
      driving.report((crossed * 1000) / (now - counted));
      crossed = 0;
      counted = now;
    }
  };

  handle = window.requestAnimationFrame(tick);
  return () => window.cancelAnimationFrame(handle);
}
