# Panel: the effects badge — one icon for what is imposed on the picture

## Demand

- **An icon in the top-right corner, with a tooltip, warns that the picture is
  sliced, that the lattice box has been changed, or that periodic context is
  drawn.** *(user, 2026-10-02: "slice, changed lattice box and periodic
  context add icon to top right with tooltips to warn users")* It came after a
  cut plane, carried in from another notebook by `syncSettings: "all"`, sat
  unnoticed on a split and made it flash while it played.
- **Periodic context is warned of whenever it is on**, its default included.
  *(user, 2026-10-02: chose "开着就显示" over "only when it differs from the
  default")*
  A single frame draws none (`../rendering/lattice-window.md`), so its badge
  does not list it *(2026-11-06)*.
- **Each warning opens its page**: the cut's the Cut plane page, the box's the
  Lattice box page, periodic context's the Structure tab with its section
  unfolded. *(user, 2026-10-02: chose "点击打开对应页面" over a reading that
  does nothing)*
- **These and the interpolated-frame badge are one icon, and hovering it
  shows the effects being imposed.** *(user, 2026-10-02: "so u see we have a
  补帧 icon, can we merge all these icons to that and when hover we see the
  effects that are being imposed")* The three separate icons of 1b05c01 are
  gone.
- **The list is never hidden by the right panel, is fully opaque, and is
  compact: each state one line at most.** *(user, 2026-10-02: "this popover
  should not be hidden by the right panel, and it should be fully not
  transparent"; "make the text more compact as well"; "ideally each state
  should be one line max")*

- **Use a regular spinner for MD loading. Hovering it shows progress and the “Cache all frames” action without clicking first.** *(user, 2026-10-24; supersedes the click-only “Download all, then play” card and the earlier wavy progress ring)*
  The action first caches the groups visible from the current viewpoint across the trajectory, then caches all remaining groups. Playback starts when the first stage is fully saved; the second stage continues in the background with bounded memory. The viewpoint is the one selected when the action starts. The spinner remains visible while downloading. The popover reports progress, speed and storage/network errors; cancelling keeps saved data and preserves whether playback has started. Closing the popover does not cancel the download. A changed scene or disposed viewer cancels pending automatic playback.

## Behaviour

- **One loading indicator for every purpose** *(user, 2026-10-30)*: viewpoint/frame loading, whole-run caching,
  cavity search and cavity following share `BufferingBadge`. Hover and keyboard focus list each active purpose
  with its own progress. Known amounts draw a determinate circular arc in the existing 22 px icon; only an unknown
  amount rotates. The ring exposes `role=progressbar`, its purpose, minimum, maximum and current value. With
  simultaneous purposes the ring represents the first known fraction in this order: frames/viewpoint, whole-run
  caching, cavities; its accessible text and the card still name every active purpose. A cavity-only sequence
  offers no frame-cache action. Completing one purpose does not close the card while another is loading.

- One 36 px icon, the square stack the interpolated frame always had, in the
  corner's row of what comes and goes (`.corner-extras`, `ui/Appearing.tsx`):
  in the panel header's row while the panel is open, in the floating row past
  the panel button while it is closed, in a lone viewer and in every pane of a
  split. Each pane's lists its own scene.
- It stands while anything is imposed and goes, as the fill badge did, when
  nothing is. Since periodic context is on by default, it stands by default on a sequence;
  a single frame draws no periodic context, so it does not stand for that.
- **Its list**, shown while the pointer is on the icon or the list (it waits
  150 ms for the pointer to cross between them), or held open by pressing the
  icon (for a touch screen), names each effect in force, one line each, an
  icon before it, in this order:
  - **Interpolated frame** (a pane of a split between two of its own frames;
    `spec/split/playhead.md`): `Interpolated frame 00–01, not computed`, or
    `Holding 00 until 01, not computed` where the pane cuts. A reading only.
  - **Ended** (a pane of a split whose run is shorter than the rail, past its last frame under Leading;
    `spec/split/playhead.md`): `Ended at 03, holding the last frame`. A reading only. It fades in on the first
    position past the last frame and out on the way back; under Normalize it never shows. *(2026-11-03)*
  - **Preview** (a streamed run's frame drawn before all of it arrived;
    `spec/rendering/trajectories.md`): `Preview, data arriving`. A reading
    only. *(2026-10-21)* While playing waits for a streamed run's frames
    from the kernel, the line is not listed: a loading ring of its own stands
    in the same row at the same size (`BufferingBadge`), as the user asked:
    "add a new icon to show buffering with a spinner" *(user, 2026-10-21)*,
    made a ring on 2026-10-22 (below).
  - **Cut plane**, while `cut` is not null: `Cut plane (h k l) at d Å`.
  - **Lattice box**, while `window` differs from the stored cell's box
    (`{origin: [0, 0, 0], offset: [0, 0, 0], tolerance: 1}`) in any field:
    `Lattice box changed`.
  - **Periodic context**, while `showPeriodicContext` is on: `Periodic
    context on`.
- **The loading spinner** (`panels/Buffering.tsx`) is a 22 px determinate progress ring inside the existing 36 px button when a fraction is known, or a rotating arc when the amount is unknown (still under reduced motion). It shows while waiting for frames, caching the run, searching cavities or following them. Hover or keyboard focus shows one opaque card containing live progress, speed and “Cache all frames”; no click is required to reveal the action. The card stays open while the pointer crosses the gap or remains over it. Click/Enter/Space pins it for touch/keyboard access. Escape, outside click and a second click close it. Hover never steals focus. The first stage caches the current viewpoint and starts playback; its button explains that behavior. The action is available to keyboard and touch users. Disk-only buffering still shows no spinner. Errors keep the control available for retry: before the first stage they leave playback paused; after it they leave playback running.
- The last three lines are buttons with a chevron: pressing one opens the
  panel if it is closed, then its page (the cut's on the cut there is, never a
  new one).
- The list is an opaque white card (the frame-rate popover's surface), put at
  the page's root (`portalHost`) and placed on the window below the icon, its
  right edge on the icon's: the panel it opens from neither clips nor covers
  it. A line too long for the window ends in an ellipsis rather than wrapping.
- Hidden with the rest of the chrome (`showChrome` off, a quiet scene,
  immersive mode). A picture never carries it (`spec/figure/picture.md`).

## Where it lives

- `web/src/panels/Effects.tsx` (what is listed, `settingEffects`, `cutName`,
  and the badge), `web/src/panels/Buffering.tsx` (the spinner and popover),
  `web/src/state/download-playback.ts` (pause/download/resume),
  `web/src/state/stream-download.ts` (bounded cache writes),
  `web/src/state/playback-buffer.ts` (`waitProgress`),
  `web/src/state/stream-fetch.ts` (`byteMeter`), `web/src/panels/Panel.tsx`
  (the two rows).

## Checks

- `web/scripts/effects-badge.test.ts`: which effects a settings object lists,
  and the cut's line naming its plane; the spinner's tooltip text and its plain arc, still where motion is reduced.
- `web/scripts/stream-fill.test.ts`: the download rate over the last 3 s.
- `web/scripts/stream-buffer.test.mjs`, driven by the slow test in
  `tests/test_viewer_streams.py`: network buffering holds the frame, shows the regular spinner and reports increasing progress and download speed in the tooltip.
- `web/scripts/download-playback.test.mjs`: hover reveals the accessible cache card; the full-cache action counts saved pieces across the entire run, including pieces saved before the action and while another request waits; the first cache stage holds the playhead, supports cancellation and retry, and starts playback while the remaining groups are still being cached, retaining the memory budget. Escape closes the popover without cancelling an active download.
- `web/scripts/effects-badge.test.mjs` (in `pnpm test:scene`): on the scene
  page, counted from the DOM: one badge listing periodic context at opening;
  the list hidden until hovered; a cut and a moved box join the same list;
  shown, the list is opaque white, inside the window, in front of the panel
  at every line, each line one line high; each line opens its page; the closed
  panel's floating row; the badge gone with nothing imposed. Fails with the
  cut's line removed.
- `web/scripts/split.test.mjs` (`pnpm test:split`): an aligned pane's list
  names the interpolated frame between two of its frames and not on one, and
  while the page plays across its gaps.
- `web/scripts/workspace.test.mjs`: under Leading a seven-frame run beside a twelve-frame one lists `Ended at …,
  holding the last frame` past its end; under Normalize the same pane lists the interpolated frame between two of
  its frames and never Ended. The line is drawn from `usePane`'s `ended` (`web/src/shell/pane.ts`): held past the
  last frame of a run of two frames or more whose frames are not spread (`paneSpread`). *(Built 2026-11-04.)*

Normal loading progress remains the current viewpoint’s playback-buffer progress. While “Cache all frames” is active, progress uses committed cache pieces across the entire run instead. The existing current-viewpoint-first download order stays in force. Any positive percentage is distinguished from zero, including below 1%. While the cache is being opened/listed, say “Preparing cache…” instead of displaying a fabricated zero. Closing the hover card never cancels caching. The progress test covers a sandboxed notebook using its parent storage bridge.

The active hover card explicitly shows **Current viewpoint** and **All frames** as two stages, each with its own percentage. Current-viewpoint groups and shared playback metadata are committed before the remaining groups are fetched. A completed first stage starts playback even while the second is blocked. Cancelling during stage two leaves that playback running. A whole-frame source may complete both stages together. *(user, 2026-10-24)*
