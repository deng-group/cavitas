# Split: one playhead

## Demand

- **One rail drives every pane.** Dragging the rail on the left, stepping, or
  playing changes the frame of every linked pane at once, before anything is
  drawn, and as fast as a lone viewer would. *(user, 2026-09-29)* The rail
  links exactly as the camera does; a rail that lags behind the camera's link
  is a bug. *(user, 2026-09-30)*
- **In the app's Workspace the playhead can be unlinked, and is linked by default.** *(user, 2026-11-04: "during
  MD by default they move together")* "One rail drives every pane" then holds for each playhead-linked set: with
  the link on (the default) that is the whole window; a group taken out of it gets its own rail and clock.
  A `Split` page has only the linked set.
- **Frame alignment is customizable.** A pane with fewer frames (a VASP band of
  four images beside a sixteen-image NEB) is placed along the others by `align`.
  *(user, 2026-09-24)*
- **How a series of frames is spread across panes is a choice: Leading or Normalize.** *(user, 2026-11-03:
  "how the frames are distributed (normalize or only use the frames at the front)")* Leading is the default.
  - **Leading:** frame `i` at position `i`; past its last frame a shorter pane holds it and its effects badge
    says "Ended".
  - **Normalize:** each pane's frames are spread over the whole rail, so all panes stand at the same fraction of
    their run: a pane of `n` frames on a rail `N` long has its frame `k` at position `k · (N − 1) / (n − 1)`.
    Between two of its real frames it glides on the spline fill below, with the interpolated badge, exactly as
    an `align`ed pane does *(user, 2026-11-03, choosing glide over step)*.
  - `align` names positions by hand and overrides both for the panes it names.
  - In the app it is the window's split card (`../desktop/workspace.md`); in Python, `Split(distribute=)`.
- **The gaps between a sparse pane's real frames are spline-filled** with the
  existing glide (Catmull–Rom). *(user, 2026-09-24)*
- **An interpolated badge** beside the panel toggle (with the panel open, past
  its header's buttons: `panes-and-layout.md`) marks a pane that is showing
  an in-between that no calculation produced. Its hover tooltip says the frame is
  interpolated. *(user, 2026-09-24, corrected in `5c16201`)*
  Since 2026-10-02 it is the effects badge's first line
  (`../panel/effects-badge.md`), one icon with the cut, box and periodic
  context lines.
  - Only a pane missing real frames shows it. A dense pane never does.
  - It shows across the whole gap, including the moves into and out of it,
    whether playing or driven by hand. It is off exactly on a real frame.
  - It fades in and out.

## Behaviour

- `align={"VASP": [0, 5, 10, 15]}` puts a four-image band on a sixteen-frame
  one. A pane that `align` does not name has its frame `i` at position `i`.
- The playhead never travels as a position per frame. The shell hands each
  pane on screen a `Motion`: a playing clock, a step walking along the ease, or
  where a hand on the rail stands. Every pane reads it on the page's animation
  frames (`followClock` in `shell/follow.ts`, one follower per pane), so how a
  message travels decides nothing about the motion.
- Every pane reads the page's motion at the page's own frame time: all of them
  run in the page's document, served or in a notebook. Every document's clock
  is coarsened from its own origin, and when panes were frames of their own,
  three panes of one band once stood a thousandth of an ångström apart.
- Keys (arrows, space, `l`) are the page's in a split, and act on every pane.
- A seek from a pane (the Properties plot or a split's own rail) goes through
  `sync/playhead.ts`'s one `PlayheadOwner`, so every pane moves in the task
  that heard it (`spec/split/link-design.md`).
- Each pane plays its own playback from that motion, in the page's one
  animation frame, and draws into the page's canvas. Nothing is copied, and
  there is no pane packet to be late.
- **Every pane waits together for a fetched run's frames** (the video demand,
  `../rendering/trajectories.md`, 2026-10-21). The page reads, on each of its
  frames, whether any pane playing a fetched run would wait at the playhead,
  on that pane's own frames (`placeOnPlayhead`, `state/playback-buffer.ts`).
  Since each pane reads the clock on its own animation frame, the page tells
  them beforehand where to stand: the clock carries a `limit`, the first frame
  ahead (within a second's worth) from which some pane may not move on, and
  stands there. On that frame the clock is set again at a rate of nought, so
  every pane holds the same frame, drawn alone, and every pane's badge says
  `Buffering`; when every pane may resume, it is set going from there at the
  rate asked. A hand on the rail stops the clock as before and is never held.

## Never

- **A pane never starts a tween of its own on a frame change.** In a pane,
  `Viewport.tsx` only lands. One did tween, and dragging the rail pulled an
  aligned pane back to the image it had left.
- The frame is never controlled from the right panel (see
  `../panel/playhead-stays-out.md`).
- A native `title` tooltip for the badge: it does not show in a notebook frame.
  `ui/Tooltip` is used.

## Status

- **Leading and Normalize are built (2026-11-04)**: `distributedAt` and `spreadAt` in `web/src/shell/protocol.ts`
  (vitest in `web/scripts/workspace.test.ts`), `Split(distribute=)` in `cavitas/studio/split.py` (`_distributed`,
  applied after `_placed`, so `align` still overrides), and the Workspace's split card. A pane reads its places
  live (`paneAt`), so a Workspace moves them as the distribution or the rail changes. A step from a pane stands
  the rail where that pane's frame is, between two of the rail's frames under Normalize, without walking on to
  the nearest. The Ended line is the effects badge's (`../panel/effects-badge.md`). In the Workspace with the
  playhead link off, only the focused group follows the rail (`../desktop/workspace.md`, Status).
- **Met, including in a notebook split.** A change of 2026-09-30 made the page
  play a copy of each notebook pane itself, so a step no longer waited on a
  message from any pane; since 2026-10-01 every pane runs in the page's own
  document and plays itself in the page's frame, which leaves nothing to copy
  or wait for (the copy, `viewer/gl/mirror-playback.ts`, and its 50 ms
  `LONGEST_HOLD` for a step it could not draw, are gone).
  - Every pane lands at one instant, not one after another: `instant.test.mjs`
    compares the panes' pictures in every screenshot while scrubbing,
    releasing between frames, playing, rebuilding mid-play, stopping, and
    dragging one pane's Properties plot; the prior design (`1acbcc4`) failed
    the rebuild-while-playing case at 1.5 px.
  - Rail to picture on 2/6/20 notebook panes: see the measurement in
    `linked-camera.md` (2026-10-01).

## Where it lives

- `shell/clock.ts` (`Motion`, `readMotion`); `sync/playhead.ts` (the
  `PlayheadOwner`) and `sync/split.ts` (`syncMotion`, `setMotion`,
  `playheadAt`) hold what was moved out of `shell/conversation.ts`; see
  `spec/split/link-design.md`.
- Alignment: `Split._placed` in `cavitas/studio/split.py`; distribution in `placeOnPlayhead`
  (`web/src/shell/protocol.ts`).

## Checks

- `web/scripts/instant.test.mjs`: every pane at one instant at every step of a
  scrub, a release, a play, a rebuild mid-play and a stop, within a tenth of a
  frame's travel and never under 0.8 px; while one pane's plot is dragged,
  within a third of a step's travel (a band cuts atoms at the panel's edge).
  *(Corrected 2026-11-04: "within 0.7 px" was older than the test's bounds.)*
- `web/scripts/link-cost.test.mjs` measures the rail as well as the camera
  (frames apart, ms; rail to picture per pane count).
- `web/scripts/sync.test.mjs` checks the playhead across panes.
- `web/scripts/notebook-split.test.mjs`: both panes drawn in the same split
  frame.
- `web/scripts/stream-split.test.mjs`: two streamed panes, one's next chunk
  held back; both wait on one frame and play on together, no preview drawn.

The loading hover card’s **Cache all frames** action pauses and resumes through the same playhead owner. Completing its current-viewpoint stage starts the shared playhead while the remaining cache stage continues, rather than starting only that pane’s local clock. *(user, 2026-10-24; preserves one-playhead behaviour)*
