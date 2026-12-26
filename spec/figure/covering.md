# Figure: what covers an object

## Demand

- **Find what stands in front of an object.** *(user, 2026-11-04, on two binding-site views where atoms sit in front of
  the CO2 guest and its contact lines: "consider if cavitas needs this feature: auto detect if there are things
  covering the target object (thus the object can mean anything), and therefore u can selectively hide the object
  (in this case atom)")*
- **Detection first, and it returns a list.** *(user, 2026-11-04, asked whether to build it with fade or hide by
  default: "build it and hiding is the next step. I think the way to go is it returns the object list that hides the
  target (group), and then we can choose what and how to respond. implement")*

  So this step detects and reports. What to do about a covering object (hide it, fade it, outline the target) is the
  caller's, with the means that already exist (`parts=` with a style), and a built-in response is a later step.
- From the brief that carried the demand *(restated, not yet confirmed by the user word for word)*:
  - the target is any object group: atom sites, a part, shapes (by index or label), a cavity marker (by label), or
    a list mixing them;
  - an object covers the target when its projected footprint overlaps the target's (grown by a margin, in px or
    Å) and it is nearer the camera than the target *at the overlap*, not merely by centre depth;
  - every copy actually drawn counts (periodic context, repeats), named by its lattice image, and the lattice box
    window is respected;
  - one result from a live view (`view.covering`), from a pure function that needs no browser (`cavitas.covering`)
    and from the page (`window.cavitas.covering`), the same for the same camera.

## Behaviour

- **Footprints.** Every object is found on the canvas pixel by pixel, at the pixel centres of the canvas in CSS
  pixels, by casting the camera's ray through each one:
  - an atom is the sphere it is drawn as (`atomRadius`: the radius table times the scale, never thinner than the
    stick), at the place its copy stands;
  - a bond is its stick, a capsule of the stick radius from one drawn atom to the other;
  - a shape is its own triangles (`shapes=`), so a dashed line is its dashes;
  - a cavity marker (page only) is the sphere of the cavity's radius at its centre;
  - a layer's shapes (page only) are the pieces they are drawn in, a stretch of a ribbon, of a tube, a sphere, a
    triangle: each placed from the rows and sizes the card places it by, and cut where the card cuts it.

  An atom a layer draws at another size is that size. One it hides is not drawn: neither it nor its bonds cover
  anything or can be a target. So under a protein's ribbon ([Bio](bio.md)) the ribbon covers, not the atoms
  it stands for.

  The depth of an object at a pixel is the distance along the camera's axis to the nearest surface the ray meets.
- **The target** is the union of its objects. Its footprint is the pixels any of them meets; its depth at a pixel
  the nearest of theirs. A bond with both ends in the target belongs to it.
  - `margin` (CSS px) and `margin_angstrom` (Å, turned into px at the target's middle) grow the footprint by a disc
    of that radius. A pixel the growth adds takes the front of the target objects within that radius: the nearest
    depth any of them reaches anywhere. So an object beside the target at its own depth does not cover it through
    the margin (its surface is nearer than the target's rim, not than the target), and one standing in front of the
    target, just clear of its outline, does.
- **Covering.** An object covers the target at a pixel of the (grown) footprint when its depth there is less than
  the target's by more than 0.001 Å. For each covering object the result gives:
  - `pixels`: how many footprint pixels it covers, and `fraction`: that over the footprint's pixels;
  - `front_pixels`: of those, how many it is the nearest drawn surface at (an object hidden behind another
    coverer covers the target and is seen nowhere there);
  - `in_front`: the largest margin, Å, by which it stands nearer than the target at the overlap;
  - what it is: `kind` `"atom"` with `site`, `image` (the lattice image of the copy), `element`, `part`, `copy`
    (`"box"`, the lattice box's own; `"context"`, added by periodic context; `"repeat"`, a repeated cell) and
    `opacity` as drawn; `kind` `"bond"` with `sites`, `images`, `elements`, `attached` (one end is a target atom)
    and `opacity`; `kind` `"piece"` with `layer`, `shape` (its name in the layer), `number` (the piece, as a click
    names it), `site` (the atom it stands on, which names the residue; null for one fixed to none), `image` and
    `opacity`; `kind` `"shape"` with `shape` (its index), `label`, `text` and `opacity`; `kind` `"cavity"`
    with `label` and `opacity`.

  The list is ordered by `pixels`, most first. `sites` lists every covering atom's site once, in that order.
  `target` gives the footprint's `pixels` and the objects it is made of; `camera`, `projection`, `size` and
  `margin_px` say what it was measured against.
- **Target forms**, the same in Python, the shell and the page:
  - an integer, or `{"site": i}`: atom `i`'s copy in the lattice box (the first drawn copy if the box draws none);
    `{"site": i, "image": [a, b, c]}`: that copy; `{"sites": [...]}`: each;
  - `{"part": name}`: the part's atoms, each its copy in the box;
  - `{"shape": k}` (index), `{"shape": "label"}` (every shape with that `label`), `{"shape": "all"}`, or
    `{"shapes": [...]}`;
  - `{"cavity": "label"}`: that cavity's drawn markers (page only);
  - a list of any of these. A target naming nothing drawn is refused by name.
- **Where it is asked:**
  - `view.covering(target, margin=0, margin_angstrom=0)` on a live view asks its page over the agent channel and
    measures the camera, settings and canvas the page holds now; `cavitas covering --target JSON` asks it from a
    shell, and `page.covering(...)` asks a `cavitas.stills` page;
  - `window.cavitas.covering(target, {margin, marginAngstrom})` in the page;
  - `cavitas.covering(view_or_structure, target, camera_angles=, camera_offset=, camera_zoom=, size=, margin=,
    margin_angstrom=, **View keywords)` works the scene out in Python, as a still of `size` CSS pixels with no panel
    beside it draws it: the drawn atoms by the page's rule (the lattice box window with its tolerance and whole
    guests, the repeat, periodic context's padding and completion), the radii and sticks by the page's styles, the
    opening framing as `Fit All` fits it (the drawn cells alone), and the camera from the frame card's `camera_angles`, `camera_offset`
    and `camera_zoom`, orthographic or perspective (with the zoom limit of `spec/rendering/zoom.md`).
- **Responding is the caller's, for now.** The result is shaped for it: `sites` goes straight into a part
  (`parts={"in front": {"sites": result["sites"], "opacity": 0.25}}`), and a bond's or shape's identity names it.
  A built-in hide or fade response is the next step and is not built. When it is, hiding an atom because it
  covers another is an explicit, user-requested exception to the rule that **an atom is left undrawn only if it is
  buried or out of view** (`spec/rendering/full-view.md`). That rule is about draw speed, and it is not changed
  here.

## Never

- Covering decided by centre depth alone: an atom whose centre is behind the target's but whose surface stands in
  front of it at the overlap covers it.
- The detection hiding or fading anything on its own.

## Status

- The pure function draws a single structure: a document with several frames, a cut plane, a camera given by
  `camera_view`, cavity markers, a chain's ribbon, and layers that do more than colour atoms are refused by name; the
  live page measures all of them as drawn.
- Coordination polyhedra, density and field surfaces, and text labels are not counted as covering objects.
- In a notebook, `view.covering` from inside a running cell is refused as `view.state` is (the widget answers only
  after the cell ends); `cavitas covering` from a shell, or `cavitas.covering`, answer at once.

## Where it lives

- `web/src/viewer/covering.ts`: the footprints and the comparison, and the drawn objects read from the
  scene's groups; `covering-rays.ts`: where a ray meets each solid, and what a cut keeps of it; `covering-pieces.ts`:
  the layers' shapes as solids; `covering-live.ts`: the live camera. The page stands its camera for the view it holds before it
  measures (`standFor` in `viewport-lifecycle.tsx`), since a view set since the last draw still stands where the last
  view's front put it. `window.cavitas.covering` (`lib/automation.ts`), `view.covering` on the agent channel
  (`lib/agent.ts`).
- `cavitas/studio/covers.py`: the same arithmetic and the scene worked out in Python; `View.covering`,
  `Stills.covering`, `ViewAgent.covering`, `cavitas covering` (`cavitas/agent/cli.py`).

## Checks

- `web/scripts/covering.test.ts` (vitest): solids placed by hand in both cameras; a ball in front covers, beside or
  behind does not, a large ball whose centre is behind covers and is hidden by the nearer one, sticks and triangles,
  the margin, `NEARER`.
- `web/scripts/covering-pieces.test.ts` (vitest): each kind of piece where its shape stands, wrapped, repeated and cut.
  `web/scripts/bio.check.mjs`: what covers an ion from a dozen sides against what is drawn over it.
- `tests/test_covering.py`: the synthetic scene (an atom in front of the target, one beside it, one behind it, an
  atom whose centre is behind the target's but whose surface covers it, one in front but clear of it until the
  margin grows) gives exact lists, turned round as well; the target forms and their refusals; the camera constants
  read from the TypeScript sources; the page's result equals the pure function's on the synthetic scene and on an
  ALF view through a moved box with a part, orthographic and perspective (past the zoom limit too, and between a
  camera move and the next draw); a served view answers `view.covering` and `cavitas covering`.
