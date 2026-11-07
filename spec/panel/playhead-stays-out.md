# Panel: the frame is not a setting

## Demand

- Which frame is on screen belongs to the frame list down the left edge and to
  the rail that scrubs between them. **Never add a frame number field, a scrub
  bar, a "frame of N" readout or any other playhead control to the panel on the
  right.** *(user)*
- **One exception, accepted by the user: the Properties tab's plot** (see
  `properties-tab.md`). *(user, 2026-09-29)*

## Behaviour

- The list and the rail are on screen with the settings panel shut, whether or
  not anybody opened a tab.
- What may live in the panel is how a frame is *reached*, not which one it is.
  The transition fold is a setting and stays.
- The step verdicts along the track are drawn by the rail (`FrameRail.tsx`).
- The Properties plot draws each frame's data, not which frame is on screen. Its
  marker rides the curve at the playhead, and a click or a drag on the curve
  seeks. It seeks through the one playhead owner (`sync/playhead.ts`), the
  same one the rail calls, so both keep one set of rules
  (`spec/split/link-design.md`). In a pane of a split, served or in a
  notebook, that owner is the page's, so a drag moves every pane in the
  pointer's own task and the plot's marker is drawn in the same frame as every
  pane's scene.
- Nothing else in the panel may move the playhead.
- The marker is moved by `onPlayhead` (`state/playhead.ts`). Every writer that
  moves the picture between frames publishes there: the clock (`travelFrames`),
  the hand-step ease in `Viewport.tsx`, a seek and its settle, a pane's `run()`.
  A new writer of the in-between position must publish there too.

## Never

- A `Playback` section at the top of the Scene tab. There was one. It said a
  third time what the list and the rail already said, one screen away from the
  list, and it was gone the moment the panel was closed.
