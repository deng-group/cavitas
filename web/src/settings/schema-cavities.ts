import { z } from "zod";

import { figure, opening, live } from "./scope";
export const cavitiesFields = {
/** Cavity markers, off by default (user, 2026-11-07: "default ... no cavity display"). */
showCavities: figure.scene(z.boolean().default(false)),
/**
   * How a cavity is drawn: as its largest sphere, as the region of space it owns, or as the channel it leaves empty
   * in a solid that fills the rest of the cell (the regions turned inside out, with no tags).
   *
   * Either way one cavity is one mark: the spheres of a cavity that holds several
   * clearance maxima are drawn as its largest (`spec/rendering/cavities.md`).
   */
  cavityMode: figure.scene(z.enum(["spheres", "regions", "channels"]).default("spheres")),
/**
   * How closely the session searches for cavities. `low` and `medium` read the spheres and the regions off one
   * clearance grid, 0.6 and 0.35 A apart; `exact` is the tessellation search. Changing it searches again.
   */
  cavityAccuracy: opening.machine(z.enum(["low", "medium", "exact"]).default("low")),
/**
   * The colour of the solid the channels are cut through, in `cavityMode: "channels"`: the walls of every channel.
   * Drawn at the fill's opacity.
   */
  channelWallColor: live.scene(z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#9aa4ae")),
/** Whether a marker is painted as a blurred cloud or as an even wash. */
  // A void has no wall, so its colour is not drawn with one: a Gaussian that
  // fades to nothing by the silhouette. The even wash is still a setting away.
  cavityStyle: live.scene(z.enum(["blur", "acrylic", "solid"]).default("blur")),
/**
   * Whether a void in front hides the void behind it.
   *
   * `null` leaves it to the style, which is what each one can carry honestly: a
   * blurred marker has no edge to hide behind -- its wash has faded to nothing
   * by its own silhouette, so the cut lands on a line with nothing on it to
   * account for it -- while an even wash ends where it says it ends and can.
   * A boolean is somebody at the panel overruling that, either way.
   */
  // Left to the style until somebody says otherwise; see `types.ts`.
  cavityHidesBehind: live.scene(z.boolean().nullable().default(null)),
// The old renderer painted 0.5 at roughly quarter strength. Start at that
  // lighter wash, keeping opacity linear so an explicit 0.5 still means 50%.
  // The full-colour badge carries identity; the fill only locates the void.
  cavityOpacity: live.scene(z.number().default(0.25)),
/**
   * What a marker's colour says: its symmetry family, or its free radius.
   *
   * `group` is the palette Python hands out, one colour per family. `size`
   * reads the radius off a continuous scale, so one radius is one colour on
   * every frame and a void that grows along a band changes colour as it does.
   */
  cavityColorBy: live.scene(z.enum(["group", "size"]).default("group")),
/** The continuous scale a quantity is read off, for every scheme that reads one. */
  cavityColorScale: live.scene(z.enum(["viridis", "plasma", "turbo"]).default("viridis")),
/**
   * The part of the scale in use, as fractions of it from its first end to its
   * last. `null` is the part that stands out from the background; see
   * `legibleWindow` in `lib/size-color.ts`.
   */
  cavityColorRange: live.scene(z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)]).nullable().default(null)),
/**
   * How radii are spaced along the size scale: in proportion, by their log, or
   * one equal step per distinct radius, which separates the close ones best.
   */
  cavitySizeSpacing: live.scene(z.enum(["linear", "log", "rank"]).default("linear")),
/**
   * The free radii, in ångström, at the two ends of the size scale.
   *
   * `null` is the smallest and largest radius over every frame of the scene
   * and of every framework shown with it; a pair pins both ends.
   */
  cavitySizeRange: live.scene(z.tuple([z.number(), z.number()]).nullable().default(null)),
/** A coloured rim outside the fill, or an unpainted band cut into it. */
  // A marker that fades out needs somewhere to stop, and the band says where
  // without putting a line in the picture.
  cavityBorderMode: live.scene(z.enum(["rim", "none"]).default("rim")),
cavityBorderWidth: live.scene(z.number().default(0.08)),
/** The border's own opacity, independent of the fill it traces. */
  cavityBorderOpacity: live.scene(z.number().default(0.65)),
/**
   * How the regions and the channels are outlined, as a drawing outlines a 3-D shape: `edges` lines the silhouette,
   * the boundary between two regions, a fold where a surface passes behind itself and a face the cell box cuts open;
   * `silhouette` the first two only (`spec/rendering/cavities.md`). The spheres' rim is `cavityBorderMode`.
   */
  regionOutline: live.scene(z.enum(["edges", "silhouette", "none"]).default("edges")),
/** The outline's width in CSS pixels, the same on any screen and in a saved picture; 1 to 8. */
  regionOutlineWidth: live.scene(z.number().default(2)),
/** The outline's colour; `null` is each region's own colour (or the channel wall colour) darkened. */
  regionOutlineColor: live.scene(z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().default(null)),
/** The outline's own opacity, independent of the fill's, so a light fill keeps a firm line. */
  regionOutlineOpacity: live.scene(z.number().default(1)),
/** Whether a region's or a channel's wall is also lined where it turns sharply, as at the rim of an opening, in the outline's width, colour and opacity; drawn only while there is an outline. */
  regionCrease: live.scene(z.boolean().default(true)),
/**
   * Whether markers blend through one another instead of occluding.
   *
   * Off, a marker reads as a body and the void behind it is cut where the two
   * cross. On, overlaps compound — two at 0.50 reach 0.75 where they cross —
   * which is how a cluster of touching cavities gets counted. Either way it
   * reaches no further than the markers: the structure around them is drawn
   * first and stands.
   */
  cavityBlend: live.scene(z.boolean().default(false)),
/**
   * The smallest cavity drawn, as a free radius in angstrom.
   *
   * A size filter over the search's own answer, not a second search. Every
   * cavity in the document was refined and measured; this decides which of them
   * the picture and the list carry, so it can be turned without paying for the
   * geometry again and without any cavity changing its radius, its position or
   * its label. Zero draws everything the search reported.
   *
   * See `SearchDocument.probeRadius` for why the floor the search ran at is the
   * bottom of this control rather than zero.
   */
  // Every cavity the search reported is drawn. The floor that decides which
  // maxima are cavities at all belongs to the search, and a picture that
  // silently applied a second one would report fewer cavities than the analysis
  // beside it. Raising this is a question somebody asks — "which of these admit
  // CO2" — and the tab says how many it is then holding back.
  cavityProbeRadius: figure.scene(z.number().default(0)),
/**
   * How many of the largest cavities to keep, or 0 for all of them.
   *
   * `analyze_cavities(top_k=...)` asks the same question of the search, and
   * asking it here instead costs nothing: the cavities are ranked by free
   * radius already, so keeping the biggest few is a filter over an answer that
   * has been paid for, not a reason to compute it again. Off by default,
   * because a picture that silently drew five of eight cavities would disagree
   * with the analysis beside it.
   */
  // Every cavity, for the same reason as the floor above it.
  cavityTopK: figure.scene(z.number().default(0)),
/**
   * Whether a scene that arrives with no cavities is searched as it opens.
   *
   * Off by default and deliberately: a search is the one thing on this panel
   * that costs, it runs in somebody's kernel rather than here, and a set of
   * fifty members would spend half a second of their session per member without
   * being asked. Turned on, it is one search per scene that has none — never a
   * second for the same member, never one while another is in flight, and never
   * a retry after a failure, because a search that failed once on a structure
   * fails the same way on the next render.
   */
  // The search is the one control here that spends somebody else's session.
  findCavitiesOnOpen: opening.machine(z.boolean().default(false)),
labelCavities: live.scene(z.boolean().default(true)),
/**
   * How solid the badge behind a cavity's name is drawn.
   *
   * At 1 the tag is a disc in the cavity's own colour that names the marker
   * even where the fill has faded to nothing. Turned down, the structure
   * behind it shows through the tag, which is what a figure wants when the
   * names are there to be read off rather than to be looked at.
   */
  cavityLabelOpacity: live.scene(z.number().default(1)),
// A tag is a name, not a solid: it is held in front of the whole scene, so
  // it is never half a word behind an atom and never gone entirely because the
  // cavity it names sits deep in the framework. The toggle puts it back among
  // the solids for anyone who wants a tag to say how deep its cavity is.
  labelsInFront: live.scene(z.boolean().default(true)),
labelPeriodicCavities: live.scene(z.boolean().default(false)),
showPeriodicCavities: figure.scene(z.boolean().default(true)),
showBoundaryCavityImages: figure.scene(z.boolean().default(true)),
/** A repeated marker's fill opacity, or null to fade with the cell it stands in. */
  periodicCavityOpacity: live.scene(z.number().nullable().default(null)),
/** A repeated marker's border width, or null to keep the width of the original. */
  periodicCavityBorderWidth: live.scene(z.number().nullable().default(null)),
/** A repeated marker's border opacity, or null to fade with its own fill. */
  periodicCavityBorderOpacity: live.scene(z.number().nullable().default(null)),
};
