# Loading: the page first, then the scene, with its progress shown

## Demand

Loading a big scene, or running the device test, takes a while. Show a loading spinner and load the rest of the page
first, so the user feels the progress instead of looking at a white screen. *(user, 2026-10-27)*

## Behaviour

- The page's own parts (the panel, the toolbar, the viewport's frame) draw as soon as the page is read, before any of a
  large scene's columns have arrived.
- Where the picture will be, a spinner says which stage the scene is in and how far along it is: receiving the scene
  (megabytes received of the total), building it, putting it on the GPU, and, the first time on a device, measuring the
  device (`spec/rendering/device-profile.md`), with which step of the test it is on.
- The spinner is the panel's regular loading spinner (`effects-badge.md`), at the viewport's centre.
- The spinner goes when the first picture is drawn. A stage that fails says so in the same place, with what to do.
- Nothing about a scene can be changed before its scene is in; the panel's controls that need it wait for it, and
  say so.

## Never

- A blank white page while a large scene arrives (today: the page waits for every column before drawing anything).

## Status

Built in part. A page whose scene's columns come beside it, or whose scene is large, draws
a loading screen as soon as it is read: the spinner at the viewport's centre with the stage (receiving, with megabytes
of the total and the share; measuring the device, step of steps; building) and the panel's frame beside it. The
panel's controls themselves still arrive with the scene, and the building and GPU-upload stages after the screen gives
way to the application are not yet shown: the viewport is empty until the first picture.

## Where it lives

`web/src/html-main.tsx` (the order), `web/src/ui/LoadingScreen.tsx`, `web/src/state/loading.ts`; the bytes come from
`fetchDocumentPieces` (`web/src/core/pieces.ts`).
