# Figure: light direction and themes

## Demand

- Add a lighting direction. *(user, 2026-09-30)*
- Add a background theme setting. *(user, 2026-09-30)*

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
- **The density layer** takes its one colour (`volumeColor`) and no fog; dots are unlit, surfaces half Lambert and half flat from the upper left with a small highlight, lightness by level (`rendering/volume-cloud.md`, `rendering/volume-surfaces.md`). *(2026-10-29)*

## Where it lives

`web/src/viewer/shading.ts` (`lightDirectionFor`), `gl/scene.ts` (`light`),
`web/src/state/themes.ts`, `web/vite.config.ts`, `panels/tabs/SceneTab.tsx`,
`cavitas/studio/figure.py` (`expand_figure`, `transparent_for`).

## Checks

`web/scripts/figure.test.ts`, `tests/test_figure.py`.
