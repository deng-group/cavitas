/**
 * The camera arithmetic, checked exactly.
 *
 * Holding a pivot still is a claim about numbers, and a browser can only ever
 * corroborate it in pixels. These run the same functions the viewer runs, with
 * no renderer involved, so a regression in the maths is caught as a number
 * rather than as a slightly different screenshot.
 *
 * The modules under test are TypeScript and this Node cannot read them. Vite is
 * already here, so each one is bundled in memory and imported as a data URL —
 * no build step, and no compiled artefact left behind to drift from the source.
 */

/** Bundle one source file and hand back its exports. */

import { rotate, toCamera, translationHolding, trackball, frustum, panBy, zoomAbout, spinAbout } from "../src/viewer/pivot";
import { check } from "./harness";
import { pickAtom, visibleCenter } from "../src/viewer/pick";
import { opaqueCenter } from "../src/viewer/drawn";
import { lookAlong } from "../src/viewer/camera";

/** A unit quaternion for `angle` radians about a normalised axis. */
function quaternion(axis, angle) {
  const half = angle / 2;
  const sin = Math.sin(half);
  return [axis[0] * sin, axis[1] * sin, axis[2] * sin, Math.cos(half)];
}

const near = (left, right, tolerance = 1e-9) =>
  left.every((value, index) => Math.abs(value - right[index]) < tolerance);

// --- the rotation itself ---------------------------------------------------
const quarterTurnAboutZ = quaternion([0, 0, 1], Math.PI / 2);
check(
  "a quarter turn about z sends x to y",
  near(rotate(quarterTurnAboutZ, [1, 0, 0]), [0, 1, 0], 1e-12),
);
check(
  "the inverse undoes the rotation",
  near(rotate(quarterTurnAboutZ, rotate(quarterTurnAboutZ, [3, -1, 2]), true), [3, -1, 2], 1e-12),
);

// --- holding a pivot -------------------------------------------------------
//
// A view is turned through an arbitrary rotation, the translation is rewritten
// to hold one point, and that point must land exactly where it started while a
// second point must not.
const axis = (() => {
  const raw = [0.37, -0.82, 0.44];
  const length = Math.hypot(...raw);
  return raw.map((value) => value / length);
})();

const before = [-2.5, 1.25, -0.75, -140, ...quaternion(axis, 0.6)];
const pivot = [4.2, -3.1, 2.8];
const elsewhere = [-6.0, 5.5, -1.2];

const target = toCamera(before, pivot);
const wanderedTarget = toCamera(before, elsewhere);

const turned = [...before.slice(0, 4), ...quaternion(axis, 0.6 + 0.45)];
const held = translationHolding(turned, pivot, target);
const after = [held[0], held[1], held[2], turned[3], ...turned.slice(4, 8)];

check(
  "the pivot keeps its camera-space position through a rotation",
  near(toCamera(after, pivot), target, 1e-9),
  `off by ${Math.hypot(...toCamera(after, pivot).map((value, index) => value - target[index])).toExponential(2)}`,
);
check(
  "everything else moves",
  !near(toCamera(after, elsewhere), wanderedTarget, 1e-3),
);
check(
  "a rotation that did not happen leaves the translation alone",
  near(translationHolding(before, pivot, target), before.slice(0, 3), 1e-9),
);

const spun = spinAbout(before, pivot, 0.45);
check(
  "spin keeps the chosen visible centre in place",
  near(toCamera(spun, pivot), target, 1e-9),
);
check(
  "spin still turns the scene around the default y axis",
  !near(toCamera(spun, elsewhere), wanderedTarget, 1e-3),
);

// A pivot at the centre of the screen has to reduce to the old behaviour, or
// clicking empty canvas in the middle would nudge the scene.
const centre = [-before[0], -before[1], -before[2]];
check(
  "pivoting on the centre leaves the view untouched",
  near(
    translationHolding(turned, centre, toCamera(before, centre)),
    before.slice(0, 3),
    1e-9,
  ),
);

{
  let snapped = null;
  const viewer = {
    getView: () => before,
    setView: (view) => {
      snapped = view;
    },
  };
  lookAlong(viewer, 0, 1, pivot);
  check(
    "an axis snap holds the opaque subject in place",
    snapped !== null && near(toCamera(snapped, pivot), toCamera(before, pivot), 1e-9),
  );
}

// --- the trackball ---------------------------------------------------------
//
// The formula is 3Dmol's, rewritten so one `setView` can carry a turn and its
// pivot correction together. What it must keep is 3Dmol's answers.
const identity = [0, 0, 0, 1];
check("a drag of nothing turns nothing", near(trackball(identity, 0, 0), identity, 1e-12));
check(
  "the turn is a unit quaternion",
  Math.abs(Math.hypot(...trackball(identity, 0.31, -0.17)) - 1) < 1e-12,
);
// Half the width of the canvas is half a turn: 3Dmol's drag of `r` is an angle
// of `2*pi*r` about the axis across the drag.
const halfTurn = trackball(identity, 0.5, 0);
check(
  "dragging half the canvas across turns the scene right round about the vertical",
  near(rotate(halfTurn, [0, 0, 1]), [0, 0, -1], 1e-12) &&
    near(rotate(halfTurn, [0, 1, 0]), [0, 1, 0], 1e-12),
);
check(
  "dragging up turns the scene about the horizontal",
  near(rotate(trackball(identity, 0, -0.5), [0, 0, 1]), [0, 0, -1], 1e-12) &&
    near(rotate(trackball(identity, 0, -0.5), [1, 0, 0]), [1, 0, 0], 1e-12),
);
check(
  "a turn from a turned scene composes rather than replaces",
  near(
    trackball(quarterTurnAboutZ, 0, 0),
    quarterTurnAboutZ,
    1e-12,
  ),
);

// The claim `trackball` makes is that it is what 3Dmol's `_handleMouseMove`
// does, so the check is against 3Dmol's own steps rather than against a feel.
// Its `Quaternion` is `[x, y, z, w]` and its trackball sets the rotation to the
// identity's `set(1, 0, 0, 0)` before multiplying in the drag and then the turn
// the drag started from.
function asMol3D(start, dx, dy) {
  const product = (a, b) => [
    a[0] * b[3] + a[3] * b[0] + a[1] * b[2] - a[2] * b[1],
    a[1] * b[3] + a[3] * b[1] + a[2] * b[0] - a[0] * b[2],
    a[2] * b[3] + a[3] * b[2] + a[0] * b[1] - a[1] * b[0],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
  const r = Math.hypot(dx, dy);
  const rs = Math.sin(r * Math.PI) / r;
  const dq = [Math.cos(r * Math.PI), 0, rs * dx, -rs * dy];
  return product(product([1, 0, 0, 0], dq), start);
}
// A quaternion and its negation are the same rotation, so the comparison is of
// what they do to a vector rather than of the four numbers.
const sameTurn = (left, right) =>
  [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ].every((basis) => near(rotate(left, basis), rotate(right, basis), 1e-12));
check(
  "the turn is the one 3Dmol's trackball would have reached",
  [
    [identity, 0.23, -0.41],
    [identity, -0.6, 0.15],
    [quarterTurnAboutZ, 0.11, 0.37],
    [quaternion(axis, 0.6), -0.05, -0.02],
  ].every(([start, dx, dy]) => sameTurn(trackball(start, dx, dy), asMol3D(start, dx, dy))),
);

// --- panning and zooming ---------------------------------------------------
//
// Both are claims about where a world point ends up on the canvas, so the test
// projects points the way the renderer does and reads the pixels back off.
const WIDTH = 1200;
const HEIGHT = 800;
const canvas = {
  getBoundingClientRect: () => ({ left: 40, top: 24, width: WIDTH, height: HEIGHT }),
};
/** Every view below stands the scene at -140, short of any structure: the camera stands 290 Å from the centre. */
const viewerFor = (ortho) => ({ CAMERA_Z: 150, camera: { fov: 20, ortho, standoff: 290 } });

/** Where a world point lands on the canvas, in client pixels. */
function project(viewer, view, point) {
  const camera = toCamera(view, point);
  const { halfWidth, halfHeight } = frustum(viewer, WIDTH / HEIGHT, view[3]);
  const depth = viewer.CAMERA_Z - view[3];
  const scale = viewer.camera.ortho ? 1 : depth / (depth - camera[2]);
  return [
    40 + ((camera[0] * scale) / halfWidth + 1) * (WIDTH / 2),
    24 + (1 - (camera[1] * scale) / halfHeight) * (HEIGHT / 2),
  ];
}

for (const ortho of [false, true]) {
  const viewer = viewerFor(ortho);
  const named = ortho ? "orthographic" : "perspective";
  const view = [-2.5, 1.25, -0.75, -140, ...quaternion(axis, 0.6)];
  // The point the scene is centred on sits at the middle depth, where a screen
  // pixel is worth exactly what `worldPerPixel` says it is.
  const middle = [-view[0], -view[1], -view[2]];

  const panned = panBy(viewer, canvas, view, 137, -58);
  const wanted = project(viewer, view, middle).map((value, index) => value + [137, -58][index]);
  check(
    `a pan of 137 by -58 pixels moves the scene 137 by -58 pixels (${named})`,
    near(project(viewer, panned, middle), wanted, 1e-6),
    `landed at ${project(viewer, panned, middle).map((value) => value.toFixed(3))}`,
  );
  check(
    `panning does not turn or zoom the scene (${named})`,
    near(panned.slice(3), view.slice(3), 1e-12),
  );
  check(
    `panning back undoes panning out (${named})`,
    near(panBy(viewer, canvas, panned, -137, 58), view, 1e-9),
  );

  // A zoom about a point has one job: leave that point where it is.
  const anchor = [40 + 0.78 * WIDTH, 24 + 0.19 * HEIGHT];
  const zoomed = zoomAbout(viewer, canvas, view, 1.6, anchor[0], anchor[1]);
  // Whatever world point is under the anchor now — found by asking which point
  // at the middle depth projects there.
  const held2 = (() => {
    const { halfWidth, halfHeight } = frustum(viewer, WIDTH / HEIGHT, view[3]);
    const camera = [(0.78 * 2 - 1) * halfWidth, (1 - 0.19 * 2) * halfHeight, 0];
    const world = rotate(view.slice(4, 8), camera, true);
    return [world[0] - view[0], world[1] - view[1], world[2] - view[2]];
  })();
  check(
    `a zoom holds the point under it (${named})`,
    near(project(viewer, zoomed, held2), anchor, 1e-6),
    `landed at ${project(viewer, zoomed, held2).map((value) => value.toFixed(3))}`,
  );
  check(
    `a zoom of 1.6 makes the scene 1.6 times the size (${named})`,
    Math.abs(
      frustum(viewer, WIDTH / HEIGHT, view[3]).halfHeight /
        frustum(viewer, WIDTH / HEIGHT, zoomed[3]).halfHeight -
        1.6,
    ) < 1e-9,
  );
  check(
    `zooming out by the same factor returns the same view (${named})`,
    near(zoomAbout(viewer, canvas, zoomed, 1 / 1.6, anchor[0], anchor[1]), view, 1e-9),
  );
  check(
    `a zoom leaves the rotation alone (${named})`,
    near(zoomed.slice(4), view.slice(4), 1e-12),
  );
}

// --- the centre of what is on screen ---------------------------------------
//
// A drag from empty canvas turns the scene about the middle of the picture, so
// the middle has to be read off the atoms that are in it rather than off the
// framing the camera happens to carry.
{
  const viewer = viewerFor(false);
  const view = [0, 0, 0, -140, 0, 0, 0, 1];
  const drawn = [
    [-4, 0, 0],
    [4, 0, 0],
    [0, 3, 0],
    [0, -3, 0],
  ];
  check(
    "a symmetric structure is centred on its middle",
    near(visibleCenter({ ...viewer, getView: () => view }, canvas, drawn), [0, 0, 0], 1e-12),
  );

  // Pan far enough that half the atoms leave the canvas: the centre must follow
  // the half that is still visible, not stay with the whole.
  const { halfWidth } = frustum(viewer, WIDTH / HEIGHT, view[3]);
  const shifted = [halfWidth + 3.5, 0, 0, -140, 0, 0, 0, 1];
  const seen = visibleCenter({ ...viewer, getView: () => shifted }, canvas, drawn);
  check(
    "panning the right half off the canvas moves the centre left with what is left",
    seen[0] < -0.5,
    `centre at x = ${seen[0].toFixed(3)}`,
  );
  check(
    "with nothing on the canvas the whole structure is averaged",
    near(
      visibleCenter({ ...viewer, getView: () => [10_000, 0, 0, -140, 0, 0, 0, 1] }, canvas, drawn),
      [0, 0, 0],
      1e-12,
    ),
  );
  check(
    "nothing drawn has no centre",
    visibleCenter({ ...viewer, getView: () => view }, canvas, []) === null,
  );
}

// --- the fully opaque subject ---------------------------------------------
//
// The orientation gizmo turns the alpha-1 subject, not the faded periodic
// context around it. Entries are intentionally offset and grouped the same way
// the scene groups its atoms, so this also checks periodic image placement.
{
  const document = { parts: [] };
  const positions = [
    [0, 0, 0],
    [2, 0, 0],
    [6, 0, 0],
  ];
  const group = (central, guest, entries) => ({ central, guest, entries, sticks: [], key: "" });
  const groups = [
    group(true, false, [
      { site: 0, offset: [0, 0, 0] },
      { site: 1, offset: [0, 0, 0] },
    ]),
    group(false, false, [{ site: 2, offset: [10, 0, 0] }]),
    group(true, true, [{ site: 2, offset: [0, 0, 0] }]),
  ];
  check(
    "the gizmo centre excludes translucent periodic and guest atoms",
    near(
      opaqueCenter(groups, positions, {
        frameworkOpacity: 1,
        periodicOpacity: 0.25,
        periodicGuestOpacity: 0.5,
        guestOpacity: 0.6,
      }, document),
      [1, 0, 0],
      1e-12,
    ),
  );
  check(
    "atoms join the gizmo centre when their effective alpha reaches one",
    near(
      opaqueCenter(groups, positions, {
        frameworkOpacity: 1,
        periodicOpacity: 1,
        periodicGuestOpacity: 1,
        guestOpacity: 1,
      }, document),
      [6, 0, 0],
      1e-12,
    ),
  );
}

// --- which atom a click picks ------------------------------------------------
//
// A selection asks which atom is under the pointer, not which centre is nearest
// it: the sphere in front wins over one buried behind it whose centre is right
// under the pointer, and a click beside every sphere takes the nearest centre
// within reach, or nothing.
for (const ortho of [false, true]) {
  const viewer = { ...viewerFor(ortho), getView: () => [0, 0, 0, -140, 0, 0, 0, 1] };
  const view = viewer.getView();
  const named = ortho ? "orthographic" : "perspective";
  const front = [0.6, 0, 5];
  const buried = [0, 0, -5];
  const [x, y] = project(viewer, view, buried);
  check(
    `the sphere in front is picked over one buried behind it (${named})`,
    pickAtom(viewer, canvas, x, y, [buried, front], [1.5, 1]) === 1,
  );
  check(
    `an atom that is not drawn is never picked (${named})`,
    pickAtom(viewer, canvas, x, y, [buried, front], [1.5, 0]) === 0,
  );
  const [bx, by] = project(viewer, view, [12, 0, 0]);
  check(
    `a click just beside an atom takes it, within reach (${named})`,
    pickAtom(viewer, canvas, bx, by, [buried, [11.6, 0, 0]], [1.5, 0.2]) === 1,
  );
  const [fx, fy] = project(viewer, view, [40, 20, 0]);
  check(`a click on empty canvas picks nothing (${named})`, pickAtom(viewer, canvas, fx, fy, [buried, front], [1.5, 1]) === -1);
}
