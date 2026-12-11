# Rendering: a loop played as passes

## Demand

- A page that plays a band by itself shows its play button playing: "when it's playing the play button should say play. This programmed playing thing might need a cavitas feature; if so, add it and merge to master." *(user, 2026-12-10, on the cavitas.app landing page, whose band was moved from outside the viewer by `window.cavitas.setPhase`, `setFrame` and `setSettings` while the button read paused)*
- Each pass of the loop: the guest (CO2) fades in on the first frame, its edge at the same pace, and the cavity display fades in with it; a rest of about 1.2 s; the band played as one smooth continuous glide, eased at both ends, never stepping between frames; the last frame held about 1.8 s; the guest and the cavity display fade out (about 0.7 s), the cavity display moves to the next of none, regions, channels, and the pass starts again. *(user, 2026-12-10)*
- The loop is declared in Python, not scripted by a host page, and lives in the viewer's playback, on the clock the play button drives. The play button shows it playing, a press pauses it, the next press resumes the loop. Under reduced motion: no fades, a plain loop. A refused value names the spelling that is accepted. *(user, 2026-12-10)*
- The spline-fitted position and velocity hold under the programmed loop: "we have this spline fitted position and velocity, but when there is programmed steps, the velocity is fucked." *(user, 2026-12-10)*

## Behaviour

`cavitas.View(sequence, loop_rest=..., loop_fade=..., loop_ease=..., loop_cycle=...)` writes `frames.loop` in the scene document: `{"rest": [first, last], "fade": seconds, "ease": bool, "cycle": [settings patch, ...]}`. Any one keyword turns passes on; the others default to no rest, no fade, the constant rate and no cycle.

| Keyword | Default | Accepted |
|---|---|---|
| `loop_rest` | `None` | Seconds, at least 0: one number for both ends, or `(first, last)` |
| `loop_fade` | `None` | Seconds, at least 0 |
| `loop_ease` | `False` | `True` or `False` |
| `loop_cycle` | `None` | A list of dicts of figure-setting keywords (`show_cavities`, `cavity_mode`, `show_polyhedra`, ...), `label_cavities` and `cavity_opacity`, one applied a pass |

One pass, in milliseconds, for `count` frames at the rate on the rate control (`fps`):

| Stage | Length | Playhead | Guests and cavity display |
|---|---|---|---|
| in | `fade` | first frame | 0 to 1, linear |
| rest | `rest[0]` | first frame | 1 |
| glide | `(count - 1) / fps` | first to last | 1 |
| hold | `rest[1]` | last frame | 1 |
| out | `fade` | last frame | 1 to 0, linear |

- The glide's playhead is a real number: `(count - 1) * s(t)`, with `s` smoothstep when eased and the identity otherwise. Each display frame draws the picture at that number through the same `between` the constant-rate clock draws through (`drawBetween`, the curve of `viewer/glide.ts`), and moves the store's frame when it crosses a whole one. The curve's position and velocity are continuous in the playhead, and the playhead is smooth in time, so the velocity on screen is continuous through every frame and zero at both ends of an eased glide. Programmed steps from outside (`setFrame`, which lands each frame as an eased discrete step) are not how a loop is played.
- The fade is a factor over what the settings draw, never a setting: the guests' group alpha and edge alpha, the regions' and channels' fade (`RegionStage.dim`), and the sphere markers' row alpha (`MarkerBatch.dim`). The panel's sliders do not move. While the factor is below 1, a cavity display that arrives or leaves does so at once: the factor is what reveals it.
- A pass's `cycle` settings are applied at its start, after the factor has gone to 0, through the store's `patch`. The first pass of a fresh play applies the first entry. Only figure settings, the cavity names and the cavity opacity may be cycled (each pass can show its cavity display at its own opacity, e.g. light regions and solid channels; user, 2026-12-11: "make transparency 0 for channel. and increase the transparency of the filled type"): they say what is drawn, are not remembered on the device and do not reach other viewers. `window`, `cut` and `repeat` are refused, being resolved against the structure or rebuilding it.
- Pressing pause stops the clock where it stands and draws the guests and the cavity display whole. Pressing play goes on from where the loop stood; if the hand moved the playhead meanwhile, the pass goes on from that frame (the start of the pass on the first frame, the start of the hold on the last, inside the glide otherwise).
- Under reduced motion there is no fade and no ease; the rests and the cycle remain, being content rather than motion, and the frames cut as every sequence does there.
- A tab that comes back after a second or more resumes the pass where it stood.
- The rate control still sets the glide's speed. The achieved rate reported is the frames crossed a second.
- Passes play on a lone viewer whose frames ride in the page and whose `playback_mode` is `"loop"`. A fetched (streamed) run and a pane of a split or a link group play the plain loop.

## Never

- A host page stepping the viewer with `setFrame` and `setPhase` on its own timer: the play button reads paused while the band moves, and each `setFrame` lands as an eased discrete step from the frame before, so the velocity stops and starts at every frame.
- Fading by writing `guestOpacity` or `cavityOpacity` every display frame: the cavity opacity is in the markers' rebuild key, so every frame rebuilt the markers and restarted their arrival; and a live setting is remembered on the device and pushed to every open viewer.

## Status

- The cavity badges (labels) do not fade with the markers.
- `playback_mode="once"` or `"ping-pong"` with a loop keyword is refused rather than combined.

## Where it lives

- Python: `cavitas/studio/pass_loop.py` (`loop_document`, the refusals), `cavitas/studio/trajectory_view.py` (`_build_trajectory`, `frames_document`), `cavitas/studio/view_build.py` (a view with no frames refuses the keywords), `cavitas/studio/view_extras.py` (typed keywords).
- Viewer: `web/src/state/pass-loop.ts` (the pass's stages, pure), `web/src/viewer/drive-passes.ts` (the wall clock), `web/src/viewer/play-passes.ts` (pause and resume, the cycle, the fade), `web/src/viewer/pass-fade.ts` (the factor), `web/src/viewer/viewport-clock.tsx` (which clock plays).

## Checks

- `tests/test_pass_loop.py`: the keywords, every refusal, the `frames.loop` block, a view with no frames.
- `web/scripts/pass-loop.test.ts`: the stage lengths and positions, a continuous velocity zero at both ends of an eased glide, the resume point for a frame, the cycle order, reduced motion, and the clock (fade before the first settings, the playhead crossing frames, the next pass's settings, resume without re-applying, a tab away).
