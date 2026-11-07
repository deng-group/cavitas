/**
 * One buffer written as a straight blend of two others.
 *
 * The whole feature is this loop. It allocates nothing, and at nine hundred
 * drawn atoms it is some seventy thousand fused multiply-adds -- which is the
 * frame on a real card and invisible behind the rasteriser on a software one.
 */
export function blend(into: Float32Array, from: Float32Array, to: Float32Array, phase: number): void {
  if (phase <= 0) {
    into.set(from);
    return;
  }
  if (phase >= 1) {
    into.set(to);
    return;
  }
  for (let at = 0; at < into.length; at += 1) {
    const start = from[at];
    into[at] = start + (to[at] - start) * phase;
  }
}


/**
 * The scene's ease, for a step taken by hand.
 *
 * **Smoothstep, `3t² − 2t³`, and the panel's own ease is deliberately a
 * different curve.** The interface has exactly one ease — exponential-out,
 * quick to leave and slow to land — and that is right for a control answering a
 * click or a section opening: something is *arriving*, and an ease-out is the
 * curve for an object entering the screen. A morph is not that. Both structures
 * are already loaded and already on screen, and neither is arriving or leaving;
 * what changes is only which of two positions each atom is between.
 *
 * The numbers say the same thing. The exponential-out in use here was at
 * **0.969 by half its duration** — more front-loaded than anything published
 * for this case. Material's `standard`, the curve it names for an object moving
 * between two already-visible states, is at 0.776 at half time; its most
 * front-loaded published curve, `decelerate`, is at 0.839. Smoothstep is at
 * exactly 0.500, which is what symmetric means and what this case asks for.
 *
 * It also has nothing to get wrong. Its derivative `6t(1 − t)` is non-negative
 * on `[0, 1]`, so it is provably monotone and cannot overshoot — and an atom
 * that overshot would be drawn somewhere neither frame puts it, which is the
 * one thing a difference-revealing transition may never do. Every curve with a
 * peak above 1 is therefore excluded outright: `easeOutBack` peaks at 1.100,
 * `easeOutElastic` at 1.373 and oscillates across the target, Android's
 * `OvershootInterpolator` at 1.132, and a damped oscillator overshoots by
 * `100·exp(−ζπ/√(1−ζ²))` per cent — 16.3 % at ζ = 0.5 — so a spring is
 * admissible only at critical damping or beyond.
 *
 * Continuous playback does not use this at all: easing each frame of a played
 * sequence would turn twelve frames a second into twelve stop-and-go pulses, so
 * a playing sequence fills its frame interval at a constant rate instead. Only
 * a *discrete* step -- an arrow key, a typed frame number, a row in the list --
 * is eased.
 */
export function ease(phase: number): number {
  if (phase <= 0) return 0;
  if (phase >= 1) return 1;
  return phase * phase * (3 - 2 * phase);
}

/**
 * Whether this system asks for less motion, in which case every step cuts.
 *
 * The frames themselves are data and playback keeps them under any preference;
 * what goes is the motion drawn *between* them, so a reduced-motion sequence
 * plays as the cut it always was.
 */
export function motionWanted(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return true;
  if (wanted === undefined) {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    wanted = !query.matches;
    query.addEventListener?.("change", (event) => (wanted = !event.matches));
  }
  return wanted;
}

/**
 * Asked on every animation frame of every pane, and reading `matches` evaluates
 * the query again each time, so the answer is kept and the query says when it
 * changes.
 */
let wanted: boolean | undefined;
