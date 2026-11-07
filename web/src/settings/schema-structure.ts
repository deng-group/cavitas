import { z } from "zod";
import { RepeatSchema } from "./schema-layout";
import { figure, live } from "./scope";
import { CELL_EDGE_COLOR } from "./constants";

export const structureFields = {
/** How many cells of the lattice are drawn, and which way they grow. */
  repeat: figure.scene(RepeatSchema),
/**
   * The lattice box as a window over the endless crystal (`viewer/origin.ts`):
   * the drawn cell spans `origin + offset` to that point + 1 on each axis.
   * `origin` comes from the anchor (Python's `window={"origo": ...}`), `offset`
   * from the sliders and the drag. `tolerance`, in angstroms, is how far past a
   * face an atom may stand to be drawn with the atoms it is bonded to.
   * `guests` picks which equivalent image a guest molecule is drawn in
   * (`spec/rendering/lattice-window.md`): each rule names the guests by any of
   * their sites (null: every guest), the face a centroid lying in a face goes
   * to, and a whole-cell step past that; the last rule naming a guest holds.
   */
  window: figure.scene(
    z
      .strictObject({
        origin: z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]).default([0, 0, 0]),
        offset: z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]).default([0, 0, 0]),
        tolerance: z.number().finite().min(0).max(3).default(1),
        guests: z
          .array(
            z.strictObject({
              sites: z.array(z.number().int().min(0)).nullable().default(null),
              side: z.enum(["low", "high"]).default("low"),
              image: z.tuple([z.number().int(), z.number().int(), z.number().int()]).default([0, 0, 0]),
            }),
          )
          .default([]),
      })
      .default({ origin: [0, 0, 0], offset: [0, 0, 0], tolerance: 1, guests: [] }),
  ),
/**
   * The cut plane through the lattice box (`spec/rendering/cut-plane.md`): the
   * lattice plane (h k l), `distance` angstroms along its normal from the box
   * centre; the atoms past it on the normal's side are not drawn. Null is no cut.
   * Python's `cut={"hkl": (1, 1, 0), "distance": 2.0}`.
   */
  cut: figure.scene(
    z
      .strictObject({
        hkl: z
          .tuple([z.number().finite(), z.number().finite(), z.number().finite()])
          .refine((hkl) => hkl.some((index) => index !== 0), "hkl must not be all zero"),
        distance: z.number().finite().default(0),
      })
      .nullable()
      .default(null),
  ),
periodicOpacity: live.scene(z.number().default(0.5)),
periodicGuestOpacity: live.scene(z.number().default(0.2)),
/** Draw the supplemental copies that make one periodic unit read continuously. */
  showPeriodicContext: figure.scene(z.boolean().default(true)),
/**
   * Whether the guests take part in that layer, when it is on at all.
   *
   * The context exists for the framework: a wall that stops at a cell face is
   * read as a hole in the structure. A guest is a body sitting in that wall,
   * and a second copy of it across the face is a second molecule as far as the
   * picture is concerned — in a band where the guest is the thing being
   * watched, that is the copy somebody counts by mistake. Turned off, the
   * framework keeps its continuity and the guests exist once, in the cell.
   *
   * It removes the copies rather than fading them, which `periodicGuestOpacity`
   * cannot do without also fading the guests in the ordinary lattice repeat.
   */
  showGuestPeriodicContext: figure.scene(z.boolean().default(true)),
/** Context copies depart from their source unit only when this is below one. */
  periodicContextOpacity: live.scene(z.number().default(1)),
/** The cell's edges, drawn by default (user, 2026-11-07: "default ... show cell edges"). */
showUnitCell: live.scene(z.boolean().default(true)),
/**
   * The colour the lattice's own edges are drawn in.
   *
   * A figure is not always laid on the slate the viewer opens on: a still saved
   * with a transparent background lands on whatever the page behind it is, and
   * the one wire in the scene that is not an atom has to be readable there.
   */
  cellColor: live.scene(z.string().default(CELL_EDGE_COLOR)),
/**
   * How thick the cell edges are drawn, in angstroms; zero is a hairline.
   *
   * A GL line is one device pixel wide whatever the scene is, so at the default
   * the frame is the same weight in a thumbnail and in a poster, and it cannot
   * be matched to anything the figure measures. Given a width it is drawn as a
   * bar instead, and `guestEdgeWidth` is then a width it can be set equal to.
   */
  cellWidth: live.scene(z.number().min(0).default(0)),
/** Draw the atoms beyond a cell face that complete bonds leaving the drawn cells. */
  completeBondsAcrossFaces: figure.scene(z.boolean().default(true)),
periodicContext: figure.scene(z.enum(["auto", "manual"]).default("auto")),
boundaryPadding: figure.scene(z.number().min(0).max(10).default(2)),
/** Fraction longer than the stated reference at which a bond is greyed. */
  stretchedBondThreshold: live.scene(z.number().default(0.15)),
/**
   * Whether the contacts the bonding rule declined are drawn as dashes.
   *
   * On, because the alternative is a picture that cannot be read: a cutoff
   * missed by a hundredth of an angstrom and a pair that was never close are
   * both drawn as nothing at all, and the first is exactly the case somebody
   * needs to see. A dash is not a bond and is never counted as one.
   */
  showDeclinedBonds: live.scene(z.boolean().default(true)),
/** How far past its cutoff a declined contact is still dashed, as a fraction. */
  // A tenth past the cutoff. Wide enough that the pair a rule declined by a
  // hundredth of an angstrom is always drawn, narrow enough that a frame whose
  // perception is complete shows nothing: over the measured corpus the band
  // holds 0.06 contacts per frame, and every one of them is a real refusal.
  declinedBondThreshold: live.scene(z.number().default(0.1)),
/**
   * Which radius table sizes an atom anywhere in the scene. See `AtomRadii`.
   *
   * It is a separate axis from the scale because no one multiplier stands in for
   * it: covalent over van der Waals is 0.26 for hydrogen, 0.43 for carbon and
   * 0.54 for aluminium, so a scale that gave a carbon its bonded size would give
   * the hydrogen beside it nearly twice one.
   *
   * These three -- the table, the scale and the stick -- are the scene's own,
   * and by default every atom and every bond in it is drawn from them. A carbon
   * in the framework and a carbon in the guest sitting inside it are the same
   * element at the same radius, so one answer is the honest default and two
   * sliders kept in step by hand was what it replaced. Either half may still be
   * told to depart; see `frameworkStyleOverride`.
   */
  // An atom opens at its covalent radius: the size it has while it is bonded,
  // so the spheres along a bond just touch. Drawn whole instead, at the van der
  // Waals radius, a framework is a solid brick of overlapping balls and the
  // linkers, the nodes and the channels that are the entire subject are all
  // interior — a true picture of the space, and an unreadable picture of the
  // structure. The van der Waals reading is one press away and is what the
  // cavity markers are measured against; see `AtomRadii` in `types.ts`.
  atomRadii: live.scene(z.enum(["vdw", "covalent"]).default("covalent")),
/**
   * How large a sphere is drawn, as a fraction of its own radius.
   *
   * **Zero is how the spheres are turned off**, which is what leaves a licorice
   * drawing: the sticks close their own joints, because a joint is drawn at the
   * stick's radius whenever the spheres ask for less. There is no separate
   * switch, so there is no second answer to whether the spheres are drawn.
   */
  // Half of that radius. At 1.00 the spheres along a bond just touch, which is
  // the truest drawing of a bonded atom and a dense one: in a framework the
  // sticks are then inside the balls and the linkers read as tubes of spheres.
  // Half leaves the bonds visible while the atoms are still bodies rather than
  // the ends of sticks, and `Covalent` is one press away for the whole reading.
  atomScale: live.scene(z.number().default(0.5)),
/** How thick a stick is, in angstrom. Zero draws no sticks at all. */
  stickRadius: live.scene(z.number().default(0.12)),
/**
   * Whether the framework is drawn from sizes of its own rather than the scene's.
   *
   * The exception, and it is worth having: a framework shrunk back off a marker,
   * or a guest drawn thin against the walls it is being fitted to, are readings
   * somebody takes deliberately. What makes it an exception rather than a second
   * copy of the question is that it is off by default and that its numbers are
   * kept while it is off -- so the switch comes back to where it was left, and
   * flipping it is how the shared reading and the departed one get compared.
   */
  // Both halves of the scene drawn from the three settings above. The numbers
  // each would depart to are carried below, unread until their switch is on, so
  // the switch is reversible.
  frameworkStyleOverride: live.scene(z.boolean().default(false)),
frameworkAtomRadii: live.scene(z.enum(["vdw", "covalent"]).default("covalent")),
frameworkAtomScale: live.scene(z.number().default(0.5)),
frameworkStickRadius: live.scene(z.number().default(0.12)),
/**
   * How solid the framework of the cell under study is drawn.
   *
   * The one thing that was missing when a guest had to be found inside its host:
   * a neighbouring cell could be faded and the cell under study could not, so the
   * walls a molecule sits in were always fully opaque in front of it. Turned
   * down, the host recedes and stays legible as a host.
   */
  // The host is opaque until somebody says otherwise. It is the thing being
  // looked into, and a scene that opened partly transparent would be making a
  // claim about what matters in it before being asked.
  frameworkOpacity: live.scene(z.number().default(1)),
/** Whether the guests are drawn from sizes of their own. See `frameworkStyleOverride`. */
  guestStyleOverride: live.scene(z.boolean().default(false)),
/** Which radius table sizes a guest atom while it departs. See `AtomRadii`. */
  guestAtomRadii: live.scene(z.enum(["vdw", "covalent"]).default("covalent")),
/** How large a departed guest's sphere is drawn. Zero draws none; see `atomScale`. */
  guestAtomScale: live.scene(z.number().default(0.5)),
/** How thick a departed guest's stick is, in angstrom. Zero draws none. */
  guestStickRadius: live.scene(z.number().default(0.12)),
/**
   * How solid every guest molecule is drawn, wherever it stands.
   *
   * The framework is what a guest is being looked at inside, and at full
   * strength a molecule filling a cavity hides the walls it is being fitted to.
   * Turned down, the whole loading fades at once — the cell under study and
   * every repeat of it together — so the guests read as bodies sitting in a
   * structure that is still there behind them. A neighbouring cell's guests
   * fade from here as well, by `periodicGuestOpacity` on top of this, so the
   * lattice recedes as one picture however faint the guests are set.
   *
   * It is one half of making a guest readable and `showGuestEdge` is the other:
   * fading it lets the walls through, and the edge is what keeps the molecule
   * itself findable once it has been faded.
   */
  guestOpacity: live.scene(z.number().default(1)),
/**
   * Whether every guest is traced with a line of its own.
   *
   * A molecule inside a framework is hidden by the framework — that is what a
   * framework is — and no amount of colour fixes it, because the atoms in front
   * are opaque bodies. This draws the guest's own silhouette as a line outside
   * it, which is the one mark that survives a crowded scene at a small size.
   *
   * It is the silhouette of the *molecule* and not of each of its atoms: the
   * line traces the outline the whole guest presents, so a CO₂ is one closed
   * shape rather than three overlapping circles with the joins showing. See
   * `viewer/gl/scene.ts` for how that union is arrived at.
   */
  // The edge is off. It is a mark laid over the scene rather than part of it —
  // a line through solid atoms is not something a camera could see — so it is
  // asked for, never assumed. Once asked for it goes through by default, since
  // an edge that the framework hides is an edge that does not answer the
  // question it was turned on for.
  showGuestEdge: live.scene(z.boolean().default(false)),
/**
   * Whether that line is drawn through whatever stands in front of it.
   *
   * On, the edge is not hidden by the framework at all: a guest deep inside a
   * pore, behind two cells of atoms, still says where it is. That is the whole
   * point of it, and it is the one thing in this scene that is deliberately not
   * a photograph — nothing occludes it, so a reader is told where to look rather
   * than shown what a camera would see. Off, the line is occluded like any other
   * body and is only an outline.
   */
  guestEdgeThrough: live.scene(z.boolean().default(true)),
/** The ink the edge is drawn in. White by default, which reads over both ends
   * of the palette and over the structure behind it. */
  guestEdgeColor: live.scene(z.string().default("#ffffff")),
/** How far the edge stands outside the guest, in angstrom. */
  // A hairline. Wide enough to survive a guest three cells back, narrow enough
  // that it never reads as part of the molecule's own size.
  guestEdgeWidth: live.scene(z.number().default(0.06)),
/**
   * The edge's own opacity, which does not follow the guest's.
   *
   * Deliberately separate: the case this exists for is a guest turned down so
   * the walls show through it, and an edge that faded with it would disappear at
   * exactly the setting that needs it most.
   */
  guestEdgeOpacity: live.scene(z.number().default(1)),
/**
   * Whether each framework node is drawn as the solid its neighbours enclose.
   *
   * The polyhedron a metal makes with the atoms bonded to it is how a framework
   * is read as a net of linked nodes rather than as a thicket of sticks: the
   * corner- or edge-sharing that leaves the cavity is visible in it, and the
   * atoms themselves stay drawn inside.
   */
  showPolyhedra: figure.scene(z.boolean().default(false)),
/** How solid a polyhedron in the cell under study is drawn. */
  polyhedraOpacity: live.scene(z.number().default(0.85)),
/**
   * The one colour every polyhedron is drawn in, or null for the colour of the
   * atom at its centre. Drawn as given, like a part's own colour: the palette
   * filter is for the element table, not for a colour chosen to stand out.
   * Python's `polyhedra_color="#4f9dde"`.
   */
  polyhedraColor: live.scene(z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().default(null)),
/** Whether the document's probability density is drawn (`spec/rendering/volume-data.md`); nothing without one. */
  showVolume: figure.scene(z.boolean().default(true)),
/** How the density is drawn: a cloud of dots, nested surfaces at fractions of the peak, or contour lines on a plane. */
  volumeMode: figure.scene(z.enum(["cloud", "surface", "contours"]).default("surface")),
/** Each dot's and each surface sheet's alpha; overlaps accumulate order-independently. */
  volumeOpacity: live.scene(z.number().min(0).max(1).default(0.35)),
/** The density's one colour, drawn as given. */
  volumeColor: live.scene(z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#c2255c")),
/**
   * Whether a run whose cell changes is drawn in its cell fitted by a damped smoothing spline, each atom at its own
   * fractional coordinates (`lib/cell-damping.ts`), so the barostat's frame-to-frame cell shake goes and a slow change
   * of the cell stays. On by default, damped over 10 frames (user, 2026-11-07: "default ... with motion dampening with
   * 10 frame"); exports of the file are not touched.
   */
  smoothMotion: live.scene(z.boolean().default(true)),
/** The damping, in frames: a change of the cell faster than this is smoothed out, a slower one kept. */
  smoothMotionDamping: live.scene(z.number().int().min(10).max(200).default(10)),
};
