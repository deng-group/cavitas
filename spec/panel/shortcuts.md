# Panel: shortcuts on a PC and on a Mac

## Demand

- "right now key bind, e.g. for fog, is designed for pc only. try to implement a similar design (adoption) for mac
  with similar key position" *(user, 2026-10-23)*
- On Ctrl + scroll: "use industry standard" *(user, 2026-10-23)*; the standard is an embedded map's: ⌘ + scroll
  zooms on a Mac (`interaction.md`).

## Behaviour

- A binding keeps its place on the keyboard where the industry standard does not say otherwise. Zoom on a Mac is
  ⌘ + scroll, as every embedded map has it, so the fog moves to ⌥ + scroll *(decided by the coordinator,
  2026-10-23, under the user's "use industry standard"; this replaces "depth fog: ⌘ + scroll" of 498fea9)*:

  | gesture | PC | Mac |
  | --- | --- | --- |
  | depth fog | Alt + scroll | ⌥ + scroll |
  | zoom | Ctrl + scroll, or a pinch | ⌘ + scroll, or ⌃ + scroll, or a pinch |
  | pan | right drag, or focused Auto scroll | right drag, ⌃ + drag, or focused Auto scroll |

  The Interaction app can make Ctrl / ⌘ + scroll pan and turn Alt / ⌥ + scroll off (`interaction.md`).
- The platform is read once, from `navigator.userAgentData.platform` and then `navigator.platform`.
- The Shortcuts list (in the Interaction app) prints the keys this keyboard has: `⌘ scroll` and `⌥ scroll` on a Mac,
  and `Ctrl scroll` and `Alt scroll` on a PC.
- A browser reports a trackpad pinch as a scroll with Control held, on both systems, so a pinch always zooms.

## Never

- ⌘ + scroll as the fog on a Mac (498fea9 had it; the industry standard gives ⌘ + scroll to zoom).

## Where it lives

`web/src/lib/platform.ts` (`bypass`, `fogKey`, `pinch`, `panClick`, `KEY`); `web/src/viewer/wheel.ts`;
`web/src/viewer/controls.ts`; `web/src/panels/Shortcuts.tsx`.

## Checks

`web/scripts/platform.test.ts`: the gestures under each platform's modifiers. `web/scripts/wheel.test.ts`: what a
wheel does under each setting and platform.
