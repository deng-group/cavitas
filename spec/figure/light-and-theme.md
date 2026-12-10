# Figure: light direction and themes

## Demand

- Add a lighting direction. *(user, 2026-09-30)*
- Add a background theme setting. *(user, 2026-09-30)*
- Add a no background mode. *(user, 2026-12-02: "add cavitas no background mode")*

## Behaviour

- `light = [right°, up°]` (Python `light=(24, 30)`): where the light comes
  from, seen from the camera. The default reproduces the old headlight
  `[0.35, 0.5, 0.79]` to within one colour level in 0.2% of pixels (the old
  vector was not unit length). It is written into the `lightDirection` uniform
  of every lit material (`scene.light`, `sharedUniforms`); the frame and the
  polyhedra are rebuilt with it. Two sliders in the Canvas fold.
- `theme`: `light`, `dark` or `print` (`web/src/state/themes.ts`). A theme is
  applied once — the panel's buttons and Python's `theme=` write its colours
  (`background`, `imageTransparent`, `cellColor`, `guestEdgeColor`, and the
  axis display's halo `axes.ink`) into the settings and are then forgotten, so
  a colour changed afterwards never contradicts a stored theme. A keyword given
  beside `theme=` wins; the theme's halo joins whatever `axes=` was given.
- The build writes the table to `cavitas/studio/assets/themes.json` in Python's
  spelling, so the two cannot disagree.
- A still with `transparent=` left out takes its theme's ground: `dark` stills
  are opaque, the others clear. A cropped opaque picture's title band is filled
  with the background.
- `showBackground` (Python `show_background=False`, the Canvas fold's
  **Show background** toggle): off, no background is drawn at all. The WebGL
  canvas clears to alpha 0 (WebGPU switches its canvas to premultiplied), and
  the page's `html`, `body`, the ground under the scene and a static export's
  page are transparent, so the structure stands on whatever page hosts it: a
  card on a board, a notebook cell, a parent page's iframe. The notebook frame
  drops its border and fill. Buttons and the panel keep their own small
  backgrounds. `background` stays the colour the fog, the outline ink and the
  chrome are composed for, so it is set to the host page's colour; the buffer
  holds colour premultiplied by coverage, so an antialiased edge composites
  over the host with no dark or white rim. A still taken with `transparent=`
  left out is transparent, whatever the theme. A split's panes keep their
  ground. *(2026-12-02)*
- **The density layer** takes its one colour (`volumeColor`) and no fog; dots are unlit, surfaces half Lambert and half flat from the upper left with a small highlight, lightness by level (`rendering/volume-cloud.md`, `rendering/volume-surfaces.md`). *(2026-10-29)*

## Where it lives

`web/src/viewer/shading.ts` (`lightDirectionFor`), `gl/scene.ts` (`light`),
`web/src/state/themes.ts`, `web/vite.config.ts`, `panels/tabs/SceneTab.tsx`,
`App.tsx` (`--color-canvas`), `viewer/viewport-clock.tsx` and
`viewport-lifecycle.tsx` (the clear alpha), `static/player.css`,
`cavitas/studio/page.py` (`_frame_style`),
`cavitas/studio/figure.py` (`expand_figure`, `transparent_for`).

## Checks

`web/scripts/figure.test.ts`, `tests/test_figure.py`.
