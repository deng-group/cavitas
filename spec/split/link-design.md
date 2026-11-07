# Split: the one sync owner

## Demand

- **One centralized sync module.** The camera link, the rail and the
  Properties plot's drag each wired their own path to the panes; build one
  instead. *(user, 2026-09-30)*
- **The plot's drag links exactly as the rail does, through an API rather
  than a plot-only case: "plan it and then see if we can have an api or
  sort".** *(user, 2026-09-30)*
- Efficiency, now that the rail matches everything else that is synced.
  *(user, 2026-09-30)*

## Behaviour

### The owner (`web/src/sync/`)

One page-scoped module, independent of React. It reaches each pane's stores
through that pane's `Runtime` (`state/runtime.ts`).

- **The playhead's owner** (`sync/playhead.ts`, `PlayheadOwner`: `hold`, `to`,
  `release`, `step`) is exactly one of:
  - a lone viewer, moving its own picture (`state/seek.ts`);
  - a split page's shell, turning a hand into the page's `Motion` and moving
    every pane with it (`sync/split.ts`);
  - a pane of a split, which owns none and hands everything to its page
    (`handPlayhead` in `sync/playhead.ts`, set by `shell/pane.ts`) as a
    `seek` or `step` message, by direct call.
  - in the app's Workspace, one owner per playhead-linked set of groups: the Workspace shell for the linked set
    (the default, every group), and a group's own shell for a group taken out of it
    (`../desktop/workspace.md`, *user, 2026-11-04*). Each set is a split page's shell to its panes; a pane still
    hands everything to the owner of its set.
  Whatever moves the playhead — the rail, the Properties plot,
  `window.cavitas.setFrame` — calls the one owner; none of them knows which
  of these it is talking to.
- **The split's route** (`sync/split.ts`), for both the camera link and the
  playhead motion, is one pass of placing followed by one pass of telling:
  1. every linked pane is placed first, in the task that heard the pointer or
     the rail (`syncMotion`, and the linked view set in the pointer event);
  2. only once every pane is placed are the panes told (`toPane`), so a
     pane's panel and picking follow what is already set.
  A motion carries a generation number (`motionStamp`); a pane's own echo
  carrying an old number is dropped.
- **Every pane draws itself**, into the page's one canvas in the page's one
  animation frame: its atoms, its followed cavities' markers and badges, its
  fog band and its axis triad. Until 2026-10-01 the page drew a copy of each
  notebook pane itself, because a sandboxed pane could not share the page's
  document; one realm per split removed the copy.

### The playhead API (`playheadOf` in `sync/playhead.ts`)

- A widget that moves the playhead asks for its scene's owner,
  `playheadOf(runtime)`, and drives it from its own pointer handlers with
  `hold`, `to`, `release` and `step`, in the pointer's own task. A pane's is
  its page's (`handPlayhead`); a lone viewer's is its own. The widget never
  knows which.
- The Properties tab's plot is the first such widget (`properties-tab.md`);
  the rail is the shell's own.
- Until 2026-10-01 a notebook pane's widget also registered itself
  (`holdPlayhead`, `sync/handles.ts`) so the page could lay a surface over it
  and draw its marker, since the page and a sandboxed pane could not share a
  pointer. That registration is gone with the sandbox.

### Efficiency

- A pane draws its own step once, in the page's frame, and nothing is
  serialised or sent: no scene packets, no frame windows.

## Never

- **Pane -> shell -> pane before drawing.** The pane drew its own step first
  and posted it back, so every pane was a message behind the hand that moved
  it. Replaced by the split's route above.
- **Holding the page's frame for a pane's step** (`LONGEST_HOLD`, 50 ms). The
  split used to wait for every moving pane's own drawn step; with every pane
  drawing in the page's frame there is nothing to wait for.
- **A second copy of a pane's scene.** The notebook mirror (until 2026-10-01)
  needed motion numbers, protected fields and a hold to keep its copy from
  standing on an older step than the pane; each was a fix for a copy that
  should not exist.
- **Per-step CPU placement of cavity markers.** A followed sequence's markers
  were rebuilt or repositioned on the CPU on every step; they are now placed
  on the card by the same weights that move the atoms
  (`spec/rendering/cavities.md`).
- **Per-draw badge sorting.** Badges were sorted far-to-near every draw so
  translucency stacked correctly; the sort is gone, replaced by a depth each
  in-front badge writes for itself (`spec/rendering/cavities.md`).

## Where it lives

- `web/src/sync/playhead.ts`, `web/src/sync/split.ts`.
- Rendering side: `viewer/gl/shared.ts` (`SharedCanvas`).
- `lib/automation.ts` `setFrame` submits through the owner (it used to move
  only its own pane in a split).

## Checks

- `web/scripts/instant.test.mjs`, `link-cost.test.mjs`
  (`spec/split/playhead.md`).
- `web/scripts/properties.test.mjs` (the plot's handle —
  `spec/panel/properties-tab.md`).
- `web/scripts/notebook-split.test.mjs`, `sync.test.mjs`, `sync-all.test.mjs`.
