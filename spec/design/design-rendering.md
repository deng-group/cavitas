# Cavitas — Rendering Reference

> The structure is the display type. Nothing drawn should be harder to look at than the thing it is drawing.

This is the companion to `design.md`. That file governs the panel — the pane of frosted glass, the hairlines, the pill controls. This one governs the other ninety per cent of the window: the scene itself, and the three things that decide whether an hour in front of it is comfortable or exhausting. Those three are how hard the light falls, how strong the colours are, and how the depth is taken apart.

The single source of truth for the code is `web/src/viewer/gl/imposters.ts`, `web/src/lib/color.ts` and `web/src/viewer/fog.ts`. The tables below describe what is in those files; a value changed here and not there is simply wrong. The lighting band and the fog curve are both written in the imposters' own GLSL and are set by uniform — `shading.ts` is now the one number that maps a setting name to a floor, and `fog.ts` solves the band that curve is measured over.

## The renderer this draws on

**The scene was moved off 3Dmol.js and onto three.js on WebGL2.** The reason was not the library's age: it is that trajectory playback and the depth cue reached past its public API in fifty-two places — `molObj`, `geometryGroups`, `vertexArray`, `shapeObj`, `.globj` — and every one of those failed by drawing wrong pixels rather than by throwing.

A standalone spike stood the new seam up and checked it before any of the viewer was ported onto it; it has been deleted now that the viewer itself drives that seam. Three things had to hold, on the software rasteriser every pixel test and every movie in this repository runs on:

| what had to hold | measured |
| --- | --- |
| `gl_FragDepth` works | a stick buried entirely inside an atom draws as **nothing** — with a quad's own depth it would punch through the ball |
| and is pixel-stable | redraw, camera turned away and back, resize round trip and zoom round trip are each **pixel-identical**, under `ANGLE (Vulkan, SwiftShader)` at `WebGL GLSL ES 3.00` |
| a blend of two frames is the in-between | all seven blend checks pass, and by construction rather than by discovery — two position textures and one `phase` uniform |

A frame of playback is one upload of `sites × 4 × 4` bytes — 1.6 kB at 104 sites, 160 kB at ten thousand atoms — and a draw. It does not grow with the lattice repeat or the bond count, because an instance carries a site *index* rather than a position.

## The problem this file exists for

**A periodic structure is a wall of spheres, and every default a molecular viewer ships makes that wall harder to read than it needs to be.** One protein drawn with a hard light and a saturated palette is a picture. Nine hundred atoms drawn the same way is a field of high-frequency contrast with nowhere for the eye to settle, and the fatigue is not a matter of taste — it is the same edge density that makes a striped pattern uncomfortable to look at. Cavitas is used for hours at a time on lattices of that size, so the defaults here are chosen for the wall rather than for the single molecule.

**Three separate things drive it, and they are independent controls because they have independent causes.** Lighting decides how much of the luminance range each individual sphere spends. Saturation decides how much chroma the palette carries before any light reaches it. Depth decides how much of the contrast in the picture is spent on spheres that are not the subject — it does not remove them, it ranks them, which is what lets the whole structure stay in view without all of it shouting. Turning one down does not substitute for turning another down, and a single "make it calmer" control would have hidden that.

## Lighting — the `rendering` setting

**One directional light and no ambient term at all is what a molecular viewer ships by default, and it is what this one started from.** Lighting of that kind reduces to `colour * max(dot(normal, light), 0)` — Lambert's cosine law, applied without a floor. A sphere therefore runs from its own full colour at the lit pole to pure black across the terminator, and the far half of it is black on any background. That is the "shadow thing" on the atoms, and it is not a shadow: nothing is casting it, and it carries no information the silhouette does not already carry.

**The fix is to spread the light rather than to move it.** Moving the light only moves the crescent. Where the light comes from is still a setting — `light = [right°, up°]` from the camera, `[24, 30]` by default, which is the headlight the shaders were written against — because a figure turned to its best side may want the highlight elsewhere (user, 2026-09-30); it is the band below, not the direction, that keeps the far half of a sphere off black. What is substituted instead is a half-Lambert wrap — `dot * 0.5 + 0.5` — which is Valve Software's technique from the Half-Life 2 shading model and not this project's invention, remapped afterwards into a stated band of the atom's own colour. The wrap removes the hard terminator; the band decides what the two ends of the remaining gradient are worth.

| Setting | Band | What it is for |
|---------|------|----------------|
| `shaded` | the untouched `max(dot, 0)`, so `[0, 1]` | the plain Lambert term, kept so any figure made before this setting existed reproduces the formula it was drawn with |
| `soft` | `[0.685, 1.00]` | The default. The same modelling, lifted well off black: a sphere still reads as a sphere and the darkest it goes is a little over two thirds of its colour. The shade is the tiring part of a wall of identical spheres and it says nothing the silhouette has not, so the default carries the least of it that still rounds one |
| `matte` | `[0.85, 1.00]` | Barely lit. The light separates touching spheres and does nothing else, which is what a figure of a large lattice wants |

**Contrast per sphere is the number these settings actually move.** Under `shaded` it is unbounded — the ratio of the lit pole to the terminator is infinite. Under `soft` it is 1.46 to 1, under `matte` 1.18 to 1. That is the whole mechanism, and it is why the setting is worth a control rather than a constant.

**Pulling the ceiling down as well as the floor up was tried, and is wrong.** A band like `[0.54, 0.82]` is lower in contrast and lower in brightness, and it reads as a photograph taken in poor light rather than as an object under even light. Brightness belongs to the palette filter below, where taking it down keeps the hues instead of greying the light.

**The band is a uniform, and it used to be a shader rewrite.** Under the renderer this replaces the lighting lived inside a library, spelled identically in five of its shaders, and none of it was reachable: the bundle kept its WebGL module private, so `ShaderLib` could be neither read nor written. What was public was the renderer, and every program it ever built passed through one `buildProgram` call on its prototype — so the expression was substituted on its way to the compiler and the whole scene then had to be walked marking every material as needing to be built again. The imposters compute their own lighting from a floor uniform. A change of style is one write per material and nothing is recompiled at all.

**The cavity markers are untouched by all of this, because they are already unlit.** `flattenShading` in `viewer/depth.ts` puts them on the `basic` shader so a marker keeps the flat colour it was given. A marker is a void rather than a body, and lighting a void is a category error.

## Colour — the `saturation` setting

**The Jmol palette is published at full saturation, and that is a labelling decision rather than a viewing one.** Oxygen is `#FF0D0D`, the most red a screen can make. The palette was drawn to name elements unambiguously in a printed table, and it does that well; a wall of it on a backlit display for an hour is a different question. No change to the lighting helps, because lighting scales a colour and saturation is what the colour *is*.

**The filter draws each colour back towards its own luminance-weighted grey, keeping `saturation` of its chroma.** The weights are the sRGB coefficients — 0.2126, 0.7152, 0.0722 — which is the standard desaturation and not this project's construction. Hues stay exactly where they are and only chroma comes off, so oxygen is still the red one and carbon still the grey one. The palette keeps meaning what it means and stops shouting it.

| Value | What it gives |
|-------|---------------|
| `1` | The default. The Jmol table exactly as published |
| `0.75` | The recommended setting for long sessions. Visibly calmer, still unmistakably the Jmol palette |
| `0.55` | A muted, brick-red-and-slate reading, for a figure that will sit on a page beside text |
| `0` | Grey. Element identity survives only as lightness |

**The default is 1 and deliberately so.** Softening the light changes how the structure is drawn; softening the colours changes what they say, and an oxygen that is not quite the published red is a thing a reader has to be told about. The filter is one slider away for anyone looking at a scene rather than photographing it.

**The filter runs over the element table alone.** Atoms, sticks and the coordination polyhedra all take their colour from that one table and are all filtered together, which is what keeps a polyhedron and the atom at the middle of it the same colour. A cavity marker is never filtered: its colour was chosen rather than looked up, and filtering a chosen colour would be the viewer arguing with the person who chose it.

**The colours a scene hands its cavities are placed rather than picked.** `_CAVITY_COLORS` in `viewer/legend.py` is five deep hues at even weight — azure, emerald, ochre, oxide red, plum — and every one of them is dark enough to carry white text, because the badge on a marker and the tag on its row in the panel are both the label in white on that colour. Even lightness across a set is what collapses red into green for a red-green reader, so the lightness and the chroma were fitted hue by hue until every pair of the five separates: the set clears a normal-vision ΔE of 15.0 and a colour-vision-deficient ΔE of 7.7 across all ten pairs, the latter of which stands only because a cavity's colour never appears without its label beside it. There are five and not six: a sixth hue cannot be added without dropping some pair under the floor, and past five the sequence repeats rather than inventing one.

**The palette is cavitas's own table at every strength, and naming somebody else's is the thing that was given up.** `colorscheme: "Jmol"` used to leave the lookup inside the renderer and draw the scene from the library's own transcription of the palette. That its transcription agreed with ours entry for entry is a fact about one release, not a reason to let a dependency decide what colour oxygen is — and the same table now colours the atoms, the coordination polyhedra, the exported model and the printed legend, pinned on both sides by `tests/test_element_colors.py`.

## Atom size — the layers and the `atomRadii` setting

**An atom has no single size, and the scene says which one it is drawing.** The van der Waals radius is the room an atom keeps from an atom it is not joined to; the covalent radius is the size it has while it is joined. At the first, two bonded atoms interpenetrate deeply and a framework is a solid brick with its linkers, its nodes and its channels all interior; at the second they just touch and the same structure is a net that can be read. The tables are `VAN_DER_WAALS_RADII` (Alvarez 2013) and `COVALENT_RADII` (Cordero 2008) in `web/src/lib/elements.ts`, the second imported from `cavitas/data/cordero-2008.json` so that the radius an atom is drawn at and the radius its bonds were perceived from cannot drift apart.

**Spheres and sticks are layers rather than modes**, as they are in PyMOL, in 3Dmol's style object and in NGL's representation list. Both on is ball-and-stick, spheres alone is space-filling, sticks alone is licorice. There is no switch for either: a layer is off when its size is zero, which both imposter shaders already discard on, so the picture and the setting can never disagree about whether something is drawn.

**A sphere is never drawn thinner than the stick that ends inside it.** The cylinders have no caps — a stick always ends inside the two atoms it joins — so `atomRadius` in `viewer/drawn.ts` takes `max(tableRadius × scale, stickRadius)`. That closes every joint, and it is also the whole of how licorice falls out of a scale of zero.

| Preset | Spheres | Sticks | What it is for |
|---|---|---|---|
| `Covalent` | covalent × 1.00 | 0.12 | the default. Spheres that just touch along every bond, so the connectivity is the picture |
| `Whole` | van der Waals × 1.00 | off | the surface the cavity search measured its voids against, so a marker stands in exactly the room the atoms leave |
| `Ball` | van der Waals × 0.28 | 0.12 | the classic reading, and exactly what this viewer drew before the tables could be chosen |
| `Stick` | off | 0.12 | connectivity at the least ink it can be drawn in, for a dense loading |

A structure with chains has a fifth choice, `Bio`, which draws them as ribbons ([Bio](../figure/bio.md)).

**The guest edge is a stencil mask, not a widened sphere.** Widening each sphere and cutting the original out of it draws a ring per atom, which for a CO2 is three overlapping circles with every internal join showing. What is wanted is the outline of the shape the guest presents, and that union is not something geometry can be widened into. So the guests first draw a pass that paints nothing and marks every pixel they cover — `depthTest` off, so a molecule behind the framework marks as readily as one in front — and the edge is then the widened copy drawn wherever that mark is absent. `guestEdgeThrough` turns the edge's own depth test off so the mark is the only thing carving it, which is what lets a buried guest be traced at all. Mol\*'s marking pass is the same idea; PyMOL has no equivalent, and `ray_trace_mode`'s outlines are an edge detector on what the camera can already see.

## Bond order — parallel lanes, not wider sticks

**Multiplicity changes the drawing, not the topology.** The scene carries an
optional order of 1, 2, 3, or 4 on a bond Python already perceived. Missing
order is single, including in older saved scenes. Order 4 means a delocalized
or aromatic bond and uses a full central stick plus broken offset strokes; it
does not assign alternating single and double chemistry that the input did not
state.

**The order is read, not asked for.** Python perceives it from what each atom
of a finite molecule is missing against its valence, and only ships what
balances exactly — see `cavitas/valence.py`. The page is handed the answer and
never derives one: a browser that inferred chemistry would be a second opinion
about the same structure, and the exports would have to agree with it.

**The lane proportions follow PyMOL and stay inside the old stick envelope.** A
double bond uses two lanes of `stickRadius / 2.5`, displaced by
`±1.5 × laneRadius`. A triple uses three lanes of `stickRadius / 3.5`, at the
centre and `±2.5 × laneRadius`. An aromatic bond keeps a full-length central
lane at `stickRadius / 2.5` and adds equally narrow offset strokes over
fractions 0.24–0.44 and 0.56–0.76 of its length;
when the aromatic topology continues from both ends, those strokes appear on
both sides. Atom spheres therefore cap the bundle under the same sizing rule as
a single stick.

**A neighbouring atom fixes the plane, and failing that the camera does.**
Aromatic neighbours take priority, then higher bond order, then site and image
indices for a deterministic tie. The guide is resolved from the live position
texture in the shader, so a trajectory can rotate a double bond with its
molecule without rebuilding its instances.

A bond with no third atom off its axis — a terminal bond, or anything in a
linear molecule, which is to say CO2 and C2H2 — has no chemical plane to
respect, and an axis-derived fallback picks one that is as likely as not
perpendicular to the screen: the lanes stack into the picture and a double bond
reads as one thin stick. So a guideless bond is displaced in *view* space
instead, `cross(viewAxis, (0, 0, 1))`, which spreads its lanes across the
screen at every camera angle and degenerates only when the bond points at the
camera, where nothing of it is visible anyway.

CPU and model exports share the guide, offsets, radii and fractions, and part
company here alone: a saved model has no camera, so a guideless bond keeps the
axis-derived plane in `export.py` and in `positionedBondRow`. Both feed the
export path only — nothing on screen reads them — so the difference is between
the screen and a file, never between two things drawn side by side.

## Cavity fills and badges

**A cavity's colour has two weights: a wash that locates the void and a solid
badge that names it.** The default `cavityOpacity` is 0.25. The old renderer
painted its 0.5 setting at about 0.24 effective opacity; the new renderer paints
the number literally. Lowering the default restores that restraint without
adding a hidden curve: explicit and remembered opacity values remain linear.
The element and cavity palettes stay unchanged, as does full-strength badge ink.

**A marker is not lit.** There is no surface in a void to catch the light, and
the moment one copy of a cavity is shaded differently from the copy beside it,
the circle where the two spheres intersect projects as a straight bright seam
across the picture -- which is exactly what it did. Every marker shell is drawn
at a lighting floor of 1.

**`cavityStyle` is three ways of saying the same measurement.**

| Style | The disc | What it is for |
|---|---|---|
| `blur` | a Gaussian in the distance from the middle, sigma 0.55 radii, gain 1 | the default. The colour has no wall anywhere, so two voids that cross add two faint tails rather than stacking one wash over another, and the structure inside a void is seen through almost clear colour |
| `acrylic` | the same disc painted evenly, with a hash of the pixel dusted into the colour | a flat translucent area at this size reads as a hole cut in the page; the grain is what Fluent puts on one to stop it |
| `solid` | an even wash at a light, vivid lift of the cavity's colour | the marker that hides the marker behind it. The palette is fitted dark for a quarter-strength wash over white; painted over the structure at full coverage that same colour is a lid, so `vivid` in `lib/color.ts` keeps the hue exactly and lifts lightness and chroma to a floor |
