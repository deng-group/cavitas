# Panel: the Interaction app — what a scroll, a drag and a key do

A page under Settings since 2026-11-07 (`settings.md`).

## Demand

- "make it default scroll dont cause shift in cavitas. amke add a new app calld interactino which can adjust key bind
  and default have scroll closed. ctrl + scroll is shift/movement" *(user, 2026-10-23)*
- On how Ctrl + scroll should behave, given that a trackpad pinch arrives in the browser as Ctrl + scroll: "use
  industry standard" *(user, 2026-10-23)*
- "plain scroll in notebook is scroll the notebook" *(user, 2026-10-23; superseded while focused below)*
- When Cavitas has focus, scrolling translates the viewpoint, including a MacBook trackpad; the gesture must not scroll the surrounding laptop page. *(user, 2026-10-24)*

## The industry standard

*(decided by the coordinator, 2026-10-23, under the user's "use industry standard")*

The standard is the cooperative gestures of an embedded map (a Google Maps embed, Mapbox GL JS and MapLibre GL JS
`cooperativeGestures`): a plain scroll over a view embedded in a page scrolls the page and never moves the view, and a
brief overlay says how to reach the view instead; Ctrl + scroll (⌘ + scroll on a Mac) and a trackpad pinch zoom.
The 2026-10-24 demand adds the focused-scene exception: clicking or tabbing into Cavitas makes Auto scrolling pan.

## Behaviour

- **Defaults** *(decided by the coordinator, 2026-10-23)*:
  - In a notebook without scene focus (the widget, a notebook output frame, a split shown in one): a plain scroll over the scene is not
    taken. The notebook scrolls, the camera does not move, and a brief overlay over the scene says
    `Use Ctrl + scroll to zoom` (`Use ⌘ + scroll to zoom` on a Mac).
  - Click or tab into the scene to focus it. With `Scroll: Auto`, a focused scene takes plain scrolling and pans the viewpoint. Pointer entry alone does not steal focus. Explicit `Page` and `Scene` bindings retain their meanings. Focus detection works inside shadow roots.
  - Ctrl + scroll (⌘ + scroll on a Mac) zooms, and so does a trackpad pinch.
  - On a page of its own without scene focus (a served page, the synchronized window, `view.show()`), where there is no page to scroll,
    a plain scroll moves the scene as it always has: a wheel zooms and two fingers on a trackpad pan.
  - "In a notebook" is read as: the viewer's page is a frame inside another page.
- **The overlay** is a glass pill in the centre of the scene, 13px body ink, `aria-hidden`. Each plain scroll the scene
  lets through shows it at once (0.05 s) and, 100 ms after the last such scroll, starts it fading: it stays one second
  and fades over one second. These timings and the wording are MapLibre GL JS's (BSD-3-Clause; the notice is in
  `web/src/viewer/scroll-hint.ts`). With Ctrl + scroll set to pan it says `to pan`.
- **A tile on home, Interaction**, after Scene. Its rows, each a setting remembered and synced like every other
  `live` setting:
  - **Scroll** (`plainScroll`): `Auto` (the default: pan with scene focus; otherwise the page in a notebook and the scene on a page of its own),
    `Page`, `Scene`.
  - **Two fingers** (`scroll`, moved here from the Scene tab, unchanged): how the scene reads a scroll it takes —
    `Auto` (a wheel zooms, a trackpad pans), `Zoom`, `Pan`. Together with Scroll this gives a plain scroll's three
    meanings: page, zoom, pan.
  - **Ctrl scroll** (`⌘ scroll` on a Mac; `ctrlScroll`): `Zoom` (the default) or `Pan`.
  - **Alt scroll** (`⌥ scroll` on a Mac; `altScroll`): `Fog` (the default) or `Off`. Off passes the scroll on as a
    plain one.
  - **Rotate about** and **Twist to roll**, moved here from the Scene tab with Two fingers, the fold they shared.
  - **Pan**: a line saying `Right drag` (`Right or ⌃ drag` on a Mac); it is not a setting.
  - **Shortcuts**: the list that was at the foot of the Scene tab, moved here, printed with this keyboard's key names
    and with the bindings as they are set.
- **A pinch always zooms.** On a Mac a pinch is a scroll with Control held, and Control + scroll zooms whatever is set.
  On a PC a pinch and Ctrl + scroll are the same event; a scroll with Ctrl held is taken for a pinch when its deltas
  are a trackpad's, and zooms; from a wheel it follows the Ctrl scroll setting.
- `Auto` is a value of its own rather than a default chosen by context, so a viewer that never touched it carries
  `auto` everywhere: the synchronized window opened from a notebook reads it as `Scene`, and `Copy this view as
  Python` does not write it.
- The app has no frame control (`playhead-stays-out.md`); `Space` is listed in the shortcuts, as before, only as a key.

## Never

- Taking a notebook scroll before the scene has focus, or passing a focused Auto scroll to the notebook.
- A touch change in this round: one finger still turns the scene and two fingers move it, in a notebook as on a page
  of its own. *(decided by the agent, 2026-10-23: the user's demand is about the scroll; a one-finger page scroll
  would take the turn away from touch screens.)*

## Where it lives

`web/src/panels/tabs/InteractionTab.tsx` (the app), `web/src/viewer/wheel.ts` (what a wheel event does, by setting
and platform), `web/src/viewer/scroll-hint.ts` (the overlay), `web/src/viewer/controls.ts` (the wheel handler),
`web/src/lib/platform.ts`, `web/src/panels/Shortcuts.tsx`, `web/src/state/schema.ts` (`plainScroll`, `ctrlScroll`,
`altScroll`), `web/src/panels/Panel.tsx` (the tile).

## Checks

- `web/scripts/wheel.test.ts`: every wheel decision under each setting, on a Mac and a PC.
- `web/scripts/interaction.test.mjs`: in a notebook-style frame a plain wheel leaves the camera alone and is not
  prevented, and the overlay shows; Ctrl + wheel zooms; the Interaction app's Scroll set to `Scene` makes the next
  plain wheel zoom.
