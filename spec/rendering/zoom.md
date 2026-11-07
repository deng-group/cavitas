# Rendering: zoom stops the camera at the structure's front

## Demand

- **The camera never goes into the unit cell when zooming in.** *(user,
  2026-10-22: "also after zoom to a certain extent we start to see camera goes
  into the unit cell. try avoid this.")*
- Restated from the brief that carried it, and taken as the demand:
  - the near plane always stays in front of the nearest drawn atom, the
    periodic context and the lattice window as drawn included;
  - zooming past the point where the camera would reach the structure's front
    keeps magnifying without moving closer: the orthographic frustum shrinks,
    the perspective field of view narrows (a dolly zoom past the limit);
  - every zoom that never reached the limit draws the picture it drew before,
    byte for byte;
  - the frame card's `camera_zoom` keeps its meaning, so a card written before
    reproduces its picture;
  - linked split panes stay identical: every pane runs the same arithmetic;
  - pan and rotate work at any zoom, and the rotation centre is unchanged;
  - a cut plane or a lattice window that hides the front atoms moves the
    limit with it: what is drawn decides, so zooming into a cut face is allowed
    up to that face.

## Behaviour

- The view is still `[mx, my, mz, distance, qx, qy, qz, qw]`, and its
  `distance` still says how large the rotation centre is drawn: a world length
  at the rotation centre spans `2 (150 − distance) tan 10°` over the canvas
  height, whatever the limit does. `camera_zoom` is `home depth / (150 −
  distance)` as before, and pan, the zoom about the pointer and the turn are
  all worked at the rotation centre, so none of them changes.
- **Where the camera stands.** Every draw measures the *front*: how far the
  drawn atoms reach towards the camera from the rotation centre, along the
  camera's axis, as the largest `axis · centre` over every drawn atom plus the
  largest drawn radius of any element in the scene. The camera stands at
  `max(150 − distance, front + 1 Å)` from the rotation centre, so the nearest
  drawn surface is at least 1 Å in front of it, and the near plane (0.1 Å)
  never reaches an atom.
  - While `150 − distance` is the larger, the camera is where it always was,
    and the projection, the fog band and the picture are those of before.
  - Past it, the camera stands back at `front + 1 Å`:
    - **orthographic**: the frustum is still sized from `150 − distance`, so it
      keeps shrinking and the picture keeps magnifying; the camera standing
      further back changes nothing a parallel projection shows;
    - **perspective**: the field of view narrows to
      `2 atan(tan 10° · (150 − distance) / standoff)`, which draws the
      rotation centre at the same size `150 − distance` would have; the
      perspective flattens as the zoom goes on.
- **What counts as drawn.** The atoms of the scene's groups as they are placed
  for this frame: the lattice box, the repeat, the periodic context, the
  guests, with the cut plane and the lattice window already applied, so an atom
  the cut hides moves the limit back to the cut face. The atoms around a moving
  box count while they are shown. A scene of more than 20 000 atom rows is
  measured from its bricks (`Detail.depthRange`), exactly, as the fog is.
- The front is measured in the draw, under the view about to be drawn, and the
  camera is refitted before the frame is rasterised, so a turn at high zoom
  never shows a frame from inside the structure. The fog band is measured from
  the camera's real standing point, so the haze is unchanged by the limit.
- A pick, the pivot under the pointer and `Viewer.project` read the camera
  where it stands (`viewer.camera.standoff`).
- Every pane of a split measures its own drawn atoms with the same function, so
  panes of the same structure under the same view stand their cameras at the
  same place.

## Never

- The camera inside the structure; the near plane cutting drawn atoms.
- A zoom that stops: past the limit the picture keeps magnifying.
- A changed meaning of `distance` or `camera_zoom`: every stored view and card
  re-aims if it changes.
- A limit from a box or a bounding sphere round the whole scene: it would stop
  the camera in front of a cut face, and before the zoom any picture drawn
  today reached.

## Status

- An atom fading out (a box move's leaving layer, 250 ms) is not measured.
- The largest radius is the largest of any element in the scene, not of the
  frontmost atom's, so the camera may stop up to the difference short of the
  nearest surface.

## Where it lives

- `web/src/viewer/gl/camera-math.ts`: `stance` (where the camera stands, its
  field of view) and `fit`; `web/src/viewer/gl/renderer.ts` places the camera
  from it and takes the front (`reach`).
- `web/src/viewer/Viewport.tsx`: the front measured in the draw hook beside the
  fog; `web/src/viewer/fog.ts` `rangeOf`; `web/src/viewer/reach.ts` the
  front of the surfaces and the largest drawn radius.
- `web/src/viewer/pick.ts`: projection at the standing point.

## Checks

- `web/scripts/near-plane.test.mjs` (`pnpm test:near-plane`): the contacts fixture's ALF cell zoomed to
  3 Å and 1 Å (the floor) from the rotation centre, turned and square on, in both
  cameras; counts the drawn atoms in front of the rotation centre whose surface
  is nearer the camera than its near plane (0 to pass), checks that the
  rotation centre is drawn at the size `150 − distance` asks for, and that a
  cut through the middle lets the camera reach the cut face; the rotation
  centre stays in the middle of the canvas.
- `web/scripts/camera-stance.test.ts` (vitest): `stance` and `fit` leave the
  camera where it was short of the limit and keep the rotation centre's scale
  past it.
- `web/scripts/picture-diff.mjs` before and after: identical on every case that
  does not reach the limit.
