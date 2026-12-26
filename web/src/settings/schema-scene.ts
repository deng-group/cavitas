import { z } from "zod";
import { DEFAULT_LIGHT } from "./constants";

import { AxesSchema } from "./schema-layout";
import { WidgetsSchema } from "./widget-sets";
import { figure, opening, live } from "./scope";
export const sceneFields = {
/** How hard the light falls across the structure. See `RenderStyle`. */
  // The scene opens softly lit. 3Dmol's own lighting leaves every sphere half
  // black, and a lattice of them is a field of hard-edged contrast with nowhere
  // for the eye to rest; the wrap keeps the same gradient and lifts its floor
  // off zero, so the atoms are still modelled and no longer glare. Depth is
  // carried by the fog and the perspective, neither of which this touches.
  rendering: live.scene(z.enum(["shaded", "soft", "matte"]).default("soft")),
/**
   * Where the light comes from, seen from the camera: degrees to the right and
   * degrees up. The default is the headlight the scene always had, upper right
   * and in front. Python's `light=(24, 30)`.
   */
  light: live.scene(z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]).default([...DEFAULT_LIGHT])),
/**
   * How much of the element colour is kept, from 1 for the Jmol palette as
   * published down to 0 for grey.
   *
   * Lighting and colour are the two things that make a wall of atoms tiring and
   * they are independent: `rendering` scales a colour and this decides what the
   * colour is. It runs over everything the scene paints — the atoms, the sticks
   * and the polyhedra that take their colour from the element table, and the
   * cavity markers, whose own palette is anchored on the hues of that table.
   * See `viewer/shapes.ts` for why a marker is not the exception it once was.
   */
  // The palette is left exactly as Jmol publishes it. Softening the light is a
  // change to how the structure is drawn; softening the colours is a change to
  // what they say, and an oxygen that is not quite the published red is a thing
  // a reader has to be told about. The filter is one slider away for anyone
  // looking at a scene for an hour rather than photographing it.
  saturation: live.scene(z.number().default(1)),
/**
   * How a step from one frame or member to the next is drawn.
   *
   * `morph` slides the atoms the two structures agree are the same one and
   * fades the rest; `cut` swaps outright, which is what this viewer did before
   * and what a reduced-motion preference forces. A morph is a *difference*
   * made visible and never a path: nothing is drawn travelling that the two
   * structures do not jointly assert, so an atom with no match fades rather
   * than flying to wherever the nearest unmatched atom happens to be.
   */
  // A step morphs by default so changing the selected scene preserves visual
  // continuity instead of arriving as an unexplained cut. This still makes no
  // motion claim the data cannot support: correspondence is checked per gap,
  // and an incompatible or ambiguous pair falls back to a cut and says why.
  // 600 ms gives the eye time to follow individual atoms across a substantial
  // structural change; this is an inspection aid rather than button feedback.
  transition: live.scene(z.enum(["morph", "cut"]).default("morph")),
/**
   * How long a discrete step takes, in milliseconds.
   *
   * A step taken by hand -- an arrow key, a typed frame, a row in the list.
   * Playing a sequence ignores this and fills the frame interval instead, at a
   * constant rate: easing each frame of continuous playback would turn twelve
   * frames a second into twelve stop-and-go pulses.
   */
  transitionDuration: live.scene(z.number().default(600)),
/**
   * What path a sequence draws between its frames, played or dragged.
   *
   * It governs the clock, a hand on the playhead rail, and the settle back
   * onto a frame when that hand lets go, so the three are one motion rather
   * than three pictures of it.
   *
   * `curve` draws one cubic through the four frames bracketing each gap, so
   * the motion has a continuous velocity across a frame instead of a corner at
   * every one; `straight` is the chord from each frame to the next. Both pass
   * through every frame exactly -- no frame is approximated either way, and at
   * a frame boundary the picture is that frame.
   *
   * It is a curve by default, and that is the opposite of the caution a morph
   * takes, for a reason that is about what the two things are. A morph is
   * between two structures that assert nothing about the motion between them,
   * so the straight line is the whole of what they support. A sequence's frames
   * are samples of one continuous motion on a time base the sequence carries,
   * and there the straight line is not the absence of a claim: it asserts a
   * velocity discontinuity at every sample, which is a claim, and a false one.
   *
   * A discrete step -- an arrow key, a typed frame, a row in the list -- is
   * unaffected and stays the eased chord: that is an arrival at a structure
   * rather than a motion being followed. See `viewer/glide.ts`.
   */
  playbackPath: live.scene(z.enum(["curve", "straight"]).default("curve")),
/**
   * Which of the frames' values the properties plot draws. A figure key, since
   * which series a scene has is the scene's; one it lacks falls back to the
   * first it has.
   */
  propertySeries: figure.scene(z.enum(["energy", "fmax", "frms", "pressure"]).default("energy")),
/** Whether energy is plotted from the first frame's, the way a band's barrier is read. */
  propertyRelative: live.scene(z.boolean().default(true)),
background: live.scene(z.string().default("#ffffff")),
/**
   * Whether the background is painted at all.
   *
   * Off, the scene is drawn on nothing: the canvas clears to alpha 0 and the page, its body and the ground under the
   * scene are transparent, so the structure stands on whatever page hosts the viewer (a card on a board, a notebook
   * cell). `background` still names the colour the fog, outline ink and chrome are composed for, which is that host
   * page's colour; a still taken meanwhile is transparent unless asked otherwise.
   */
  showBackground: live.scene(z.boolean().default(true)),
/**
   * How the camera projects, orthographic by default.
   *
   * A unit cell is a box of known edge lengths and a figure of one is read as a
   * measurement: under perspective the near face is drawn larger than the far
   * one, so two cells of the same length come out different sizes and the cell
   * frame stops being a ruler. Every crystallographic drawing program opens
   * parallel for that reason. Perspective is still one press away on the Scene
   * tab, for a picture meant to convey depth rather than dimension.
   */
  projection: live.scene(z.enum(["perspective", "orthographic"]).default("orthographic")),
scroll: live.machine(z.enum(["auto", "zoom", "pan"]).default("auto")),
/**
   * Whether a plain scroll over the scene is the scene's or the page's. `auto` is
   * the page's in a notebook frame and the scene's on a page of its own, as an
   * embedded map has it (`spec/panel/interaction.md`).
   */
  plainScroll: live.machine(z.enum(["auto", "page", "scene"]).default("auto")),
/** What Ctrl + scroll (⌘ + scroll on a Mac) does. A pinch zooms whatever this says. */
  ctrlScroll: live.machine(z.enum(["zoom", "pan"]).default("zoom")),
/** What Alt + scroll (⌥ + scroll on a Mac) does; off passes it on as a plain scroll. */
  altScroll: live.machine(z.enum(["fog", "off"]).default("fog")),
/** What a drag turns about: the middle of the picture, or what it started on. */
  // A drag turns the picture about its own middle, so the structure stays where
  // it was framed however far it is turned. Turning about whatever the drag
  // started on is the other reading, and it is a setting rather than the
  // default because it moves the picture as well as turning it.
  rotateAbout: live.machine(z.enum(["center", "pointer"]).default("center")),
/** Whether turning two fingers on a touch screen rolls the scene. */
  twist: live.machine(z.boolean().default(true)),
  /** Pulling an outer edge of the cell box out repeats the cell that way, and pushing it in takes a cell back (user, 2026-11-24: "make this option closable in setting, default on"). */
  dragCellEdges: live.machine(z.boolean().default(true)),
axes: live.scene(AxesSchema),
/**
   * Whether each atom is drawn with a contour around its own silhouette.
   *
   * It separates spheres the fog cannot: the haze says which end of the
   * structure is near, and this says which of two overlapping atoms at the same
   * depth is in front. See `viewer/outline.ts`.
   */
  // The contour is off until it is asked for. It is a drawing convention laid
  // over a rendering, and a figure that has one is making a stylistic claim the
  // person who made it should have chosen rather than inherited. It is also the
  // one setting here that adds edges to the picture rather than taking them
  // away, which is the opposite of what everything else in this file is for.
  showOutline: live.scene(z.boolean().default(false)),
/**
   * Whether the opaque picture is darkened where its surfaces hide the sky from one another: ambient occlusion,
   * drawn by WebGPU's shared effects stage (`gpu/screen-effects.ts`). Off until asked for (user, 2026-11-29).
   */
  ambientOcclusion: live.scene(z.boolean().default(false)),
/**
   * Whether a moving or playing scene may be drawn at a lower resolution, and with one sample a pixel, when the card's frames cost more than the frame-cost governor's budget (`gl/governor.ts`). Off, every frame is drawn at full resolution whatever it costs (user, 2026-12-15: "when there are not so many stuff to render, it still gets very blurry ... there should be a setting for us to choose if to enable the blur"). Off by default (user, 2026-12-21: "its resolution do not decrease during rotation by default"); `adaptive_resolution=True` lets a scene too heavy for the card stay smooth.
   */
  adaptiveResolution: live.machine(z.boolean().default(false)),
/**
   * How dense the depth haze is, as a density rather than a distance.
   *
   * It is the exponent's scale in `1 - exp(-t²)`, with `t` running from 0 at the
   * frontmost atom to this value at the backmost, so the back of the structure
   * keeps `exp(-fog²)` of itself whatever the scene's size or zoom. 0 is off,
   * the working range is roughly 0.5 to 3, and the slider runs to 10 as
   * headroom. See `viewer/fog.ts`.
   */
  // The scene opens under OpenGL's own default fog density, which is 1. There
  // is no better-justified number to open on: the setting is now the exponent's
  // scale in an `EXP2` fog, and 1 is what every fixed-function pipeline that
  // ever shipped one used until told otherwise.
  //
  // It is also a good number for this scene. A periodic structure drawn flat is
  // a thicket nothing in it can be picked out of; at a density of 1 the back of
  // the lattice keeps `exp(-1)`, a little over a third of itself, and the middle
  // three quarters — so the cell under study reads as the surface it is while
  // the cells behind it are still there to be read. That last part is the whole
  // change: the setting used to delete them.
  fog: live.scene(z.number().default(1)),
spin: figure.scene(z.boolean().default(false)),
/** Whether this device should reuse global viewer settings in future windows. */
  rememberSettings: live.machine(z.boolean().default(true)),
/**
   * Which settings changed here land in the other viewers that are open.
   *
   * A notebook holds one viewer per cell and a person holds more than one
   * notebook, and the panel is how they have the viewer set up rather than a
   * property of any one cell: a sphere size chosen in one picture is the size
   * they want the next picture drawn at too. So `style` is the default, and it
   * carries the live keys over every viewer that did not name them in Python.
   * `off` is for two pictures deliberately set differently, side by side.
   * `all` makes every viewer one picture: every setting but the window's own
   * (`STAYS_WITH_ITS_WINDOW`) travels, figure keys and Python's values included,
   * and a viewer opened meanwhile opens on it.
   *
   * It is a decision about the device and not about one window, so it is the
   * one setting a viewer that has stopped listening still takes: switching it
   * anywhere switches it everywhere.
   */
  syncSettings: live.workspace(z.enum(["off", "style", "all"]).default("style")),
/** How far the canvas is enlarged for a capture, and for that capture alone. */
  imageScale: live.scene(z.number().default(2)),
/**
   * Whether a capture is given a transparent background.
   *
   * It is solved from two opaque captures rather than taken over a cleared
   * canvas, which does not give a transparent picture of the scene but a wrong
   * one. See `viewer/screenshot.ts`.
   */
  imageTransparent: live.scene(z.boolean().default(true)),
/** Whether a capture is trimmed to what the scene actually drew. */
  imageCrop: live.scene(z.boolean().default(false)),
/** The air a cropped picture keeps around what it drew, in CSS pixels; Python's `margin=`. */
  imageMargin: live.scene(z.number().min(0).max(200).default(8)),
/** Widen a cropped picture so the lattice box stands in its middle, left to right. */
  centerBox: live.scene(z.boolean().default(false)),
/**
   * The settings that stand on the scene as controls of their own: named sets of them, one in use, each widget a
   * setting's key and its cell on the scene's grid (`settings/widget-sets.ts`). The user's or an agent's choice of what
   * stays one press away (`widgets=["cavity_mode", "fog"]` from Python). It is this window's, like the panel, so it
   * never reaches another viewer. A key this build does not know is kept and not drawn.
   */
  widgets: live.machine(WidgetsSchema),
panelOpen: opening.machine(z.boolean().default(true)),
panelWidth: opening.machine(z.number().default(400)),
showPanelToggle: opening.machine(z.boolean().default(true)),
/**
   * Whether the scene's caption is drawn over the picture.
   *
   * It is not a control, so `showChrome` leaves it standing: a figure keeps its
   * title when the panel and its buttons go. This is the switch for a picture
   * that is captioned somewhere else — a slide, a paper, a page that already
   * names the structure above the viewer — where a second title on the canvas
   * is the same words twice. The caption itself is untouched by it, so turning
   * it back on brings the name back rather than an empty field.
   */
  showTitle: figure.scene(z.boolean().default(true)),
/**
   * Whether the controls are drawn over the scene at all.
   *
   * Off leaves the picture and the landmarks that belong to it — the
   * orientation gizmo, and the caption if there is one — and takes away
   * everything that is a control: the panel, the button that opens it, the
   * button that opens a second window. It is what a frame grab wants, and
   * what `show_chrome=False` asks for from Python; the driver's own
   * `setChrome` writes it too. Nothing about the scene changes.
   */
  showChrome: figure.machine(z.boolean().default(true)),
/**
   * Whether the controls stand out of the way until the pointer is over the scene.
   *
   * On, the buttons, the frame rail, the widgets and an open list or panel fade out when the pointer leaves the
   * picture and fade back in when it returns (or a control takes the keyboard's focus), as the full-screen mode's do;
   * the caption and the axis key stay. A board of many small cards shows its structures and not a row of buttons on
   * each. Off by default (user, 2026-12-21: "make sure its buttons do not fade when not hover as default"; it was on from 2026-11-23); `chrome_on_hover=True` fades them.
   */
  chromeOnHover: figure.machine(z.boolean().default(false)),
/**
   * Whether an open panel moves the picture into the free space beside it.
   *
   * On, the scene glides left and, where the space is narrower than it is tall, smaller, so it stands whole beside the
   * panel; closing the panel glides it back. Only the picture moves: the camera, its numbers and a picture taken stay
   * as they are (`viewer/lens.ts`). Off, the panel floats over the scene as before. On by default (owner, 2026-12-10).
   */
  frameBesidePanel: figure.machine(z.boolean().default(true)),
};
