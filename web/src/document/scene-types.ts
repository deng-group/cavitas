import type { Settings } from "../settings/schema";
import type { CellIndex, Repeat, LatticeDocument, SiteDocument, SiteTable, BondDocument, BondTable, CrossBondDocument, CrossBondTable, DeclinedDocument, BondingDocument, SearchDocument, GroupingDocument, CopyDocument, CavityDocument, CavityRegionDocument, RegionGridDocument, PolyhedronDocument, PolyhedronTable, GuestDocument, CameraRequest, ContactDocument, FramesDocument, PartDocument, ShownWithDocument, PropertiesDocument, SourceDocument, LaunchDocument, PeriodicContext, CavityOverride, Pose, ShapeDocument, VolumeDocument } from "../types";
import type { ArrowSpec } from "../viewer/arrows";
import type { LabelSpec } from "../viewer/labels";
import type { AtomTextSpec } from "../viewer/atom-text";
import type { ElementTextSpec } from "../engine/labels";
import type { ArrowLegendDocument } from "../viewer/arrow-legend";
import type { LegendDocument } from "../viewer/legend/legend";

/** The document fields only a picture reads, when it inks its marks; a live page can be handed new ones (`ViewerHandle.setMarks`). */
export type MarkFields = Partial<Pick<SceneDocument, "arrows" | "arrowLegend" | "legend" | "text" | "atomText" | "cavityText">>;

export interface SceneDocument {
  /** Public engine layers, preserved in all scene carriers. */
  layers?: Record<string, import("../engine/layers/schema").LayerDescription>;
  /** Where the page asks its kernel for the arrays its layers name. */
  layerSource?: { token: string; urls: string[] };
  source?: SourceDocument;
  launch?: LaunchDocument;
  /** The atoms picked when the page opens, from a frame card. */
  picked?: { site: number; image: CellIndex }[];
  /** Energies, forces and stresses per frame; absent when the frames carried none. */
  properties?: PropertiesDocument;
  /** A vector at every site, drawn as an arrow from its atom; see `viewer/vectors.ts`. */
  vectors?: import("../viewer/vectors").VectorsDocument;
  /** The place the panel opens on, over the one it was last left at (`View(panel_place=...)`). */
  panelPlace?: import("../state/store-types").PanelPlace;
  /** The link group this page shares its camera and playhead with (`spec/split/link-groups.md`). */
  linkGroup?: import("../link/protocol").LinkGroup;
  periodicContext?: PeriodicContext;
  /** The atoms Python anchored the lattice box on (`window={"origo": [...]}`), for the Lattice box page. */
  windowAnchor?: { sites: number[] };
  selectionIndex?: number;
  selectionCut?: string;
  /**
   * The run a member is a frame of, where the members of a set are the frames of one run whose cell changes: two
   * members of one run agree site for site, so a step between them slides its atoms and carries its cavities by name
   * across the change of cell (`spec/desktop/app.md`).
   */
  selectionRun?: string;
  version: number;
  title: string;
  lattice: LatticeDocument;
  /** Read through `sitesOf` (`document/sites.ts`). */
  sites: SiteDocument[] | SiteTable;
  /** The chains and residues of a protein or a nucleic acid. Read through `residuesOf` (`document/residues.ts`). */
  residues?: import("./residues").ResiduesDocument;
  /** What the settings of features stand at where that is not their default, by namespace and name; Python's `feature_settings`. */
  featureSettings?: Record<string, Record<string, unknown>>;
  mixedSites?: Record<string, { symbol: string; fraction: number }[]>;
  guestIndices: number[];
  /**
   * The bonds Python perceived inside one cell.
   *
   * Absent in a document written before version 3, and then the page falls back
   * to the bonds 3Dmol assigns from the atom positions -- which is the older
   * behaviour and not a better one.
   */
  bonds?: BondDocument[] | BondTable;
  bonding?: BondingDocument;
  /** Read through `bondsOf` (`document/bonds.ts`). */
  crossBonds: CrossBondDocument[] | CrossBondTable;
  /** The metal and metalloid sites, where a linker completed across a face stops. Absent before cavitas wrote it. */
  metalSites?: number[] | Uint32Array;
  /** Contacts the rule declined. Absent in a scene written before version 5. */
  declined?: DeclinedDocument[];
  /** How far past its cutoff `declined` was gathered, as a fraction of it. */
  declinedEnvelope?: number;
  copies: CopyDocument[];
  cavities: CavityDocument[];
  /**
   * What the scenes shown with this one hold between them — members of one
   * list, or panes of one page — so a scale read in one of them is read the
   * same in all. Absent on a scene shown alone; written by
   * `cavitas/studio/together.py`, where each fact is computed.
   */
  shownWith?: ShownWithDocument;
  search?: SearchDocument | null;
  /** Every grouping these cavities admit. Absent in a scene written before it. */
  grouping?: GroupingDocument | null;
  polyhedra?: PolyhedronDocument[] | PolyhedronTable;
  /** `false` when the scene was opened without its polyhedra, which are built when first shown; absent means built. */
  polyhedraBuilt?: false;
  /** A probability density over the cell, prepared in Python (`spec/rendering/volume-data.md`). */
  volume?: VolumeDocument;
  /** Shapes placed by hand, Python's `shapes=`; see `viewer/placed-shapes.ts`. */
  shapes?: ShapeDocument[];
  /** Each cavity as a region, for `cavityMode: "regions"`; `reason` says why there are none when there are none. */
  cavityRegions?: { grid: RegionGridDocument | null; regions: CavityRegionDocument[]; reason: string | null };
  guests: GuestDocument[];
  /**
   * Named sets of atoms and bonds, each carrying how it is drawn.
   *
   * Absent in a scene written before version 6, and then there are none — which
   * is also what an ordinary scene carries, so there is nothing to tell apart.
   */
  parts?: PartDocument[];
  /** Motion arrows a picture inks over the frame on screen; see `viewer/arrows.ts`. */
  arrows?: ArrowSpec[];
  /** False draws with no multisampling, for a picture taken in half the time; see `rendererFor`. Read when the viewer starts. */
  antialias?: false;
  /** What the marks mean, set on the picture beside them; absent when off. See `viewer/arrow-legend.ts`. */
  arrowLegend?: ArrowLegendDocument;
  /** A picture that is only a key: cavity colours, atoms, parts, marks, words. Absent when off. See `viewer/legend/legend.ts`. */
  legend?: LegendDocument;
  /** Text set beside groups of atoms on a picture, Python's `text=`; see `viewer/labels.ts`. */
  text?: LabelSpec[];
  /** Text printed on atoms, Python's `atom_text=`; see `viewer/atom-text.ts`. */
  atomText?: AtomTextSpec[];
  /** Text printed on cavity markers, Python's `cavity_text=`: each cavity's label and what is printed on it, pairwise. */
  cavityText?: (Omit<ElementTextSpec, "ids"> & { labels: string[] })[];
  /** One structure's coordinate frames, when the scene is a sequence. */
  frames?: FramesDocument;
  contacts?: ContactDocument;
  repeat: Repeat;
  style: Partial<Settings>;
  camera?: CameraRequest;
  /** Python's `cavity_overrides`: by family ("A") or cavity ("A1") label at the document's tolerance. */
  cavityOverrides?: Record<string, CavityOverride>;
  /** Python's `poses`: each guest's pose, by the cavity label it sits in at the document's tolerance. */
  poses?: Record<string, Partial<Pose>>;
}

