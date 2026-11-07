/**
 * What the points path draws, read from the document's columns with nothing made a site (`spec/rendering/webgpu.md`,
 * "The points path").
 *
 * A point is a site at its place in the box (`siteHomes`: most stand in the stored cell, the few that do not are
 * listed with their image), then, with `completeBondsAcrossFaces`, each atom that completes a bond leaving the box,
 * once, as the periodic context's one layer adds it (`viewer/periodic-context.ts`). The sticks are the cell's bonds
 * between two sites standing where the bond puts them, read from the bond columns when they are first drawn, and the
 * `links` every other drawn bond makes: to a completing atom, or across a face.
 */
import type { Floats, SceneDocument, Settings, Vec3 } from "../../types";
import { sitesOf } from "../../document/sites";
import { bondsOf } from "../../document/bonds";
import { cellOffset } from "../../lib/math";
import { movedHomes } from "./homes";
import { orderOf } from "../gl/packed-positions";
import { STRETCHED_BIT } from "./wgsl-sticks";

export interface PointsSource {
  readonly document: SceneDocument;
  /** Sites, then the completing atoms: `points` in all. */
  readonly sites: number;
  readonly points: number;
  /** The sites' own cartesians, the document's column. */
  readonly positions: Floats;
  /** Each site's element: an index into `symbols`, the document's own, in its order. */
  readonly symbolOf: ArrayLike<number>;
  readonly symbols: readonly string[];
  /** The sites standing in another image, and where they stand there (their own point plus the image's offset). */
  readonly moved: { sites: Uint32Array; places: Float32Array };
  /** The completing atoms: which site each is, where it stands and its element. */
  readonly extra: { sites: Uint32Array; places: Float32Array; elements: Uint8Array };
  /** Sticks other than a cell bond between two unmoved sites: pairs of points, the first's top bit if stretched. */
  readonly links: Uint32Array;
  /** Whether a site stands outside the stored cell, for the cell's bonds read when the sticks are first drawn. */
  readonly isMoved: (site: number) => boolean;
  readonly stretchedOver: number;
  /**
   * A played run's points (`points/frames.ts`): each site once, at its place in the groups' order (`orderOf`) and in
   * the stream's tile, so a packed frame places it; null for a still scene.
   */
  readonly motion: { readonly place: Int32Array; readonly tileOf: Int32Array } | null;
  /** The box every point stands in, radii aside. */
  readonly lower: Vec3;
  readonly upper: Vec3;
}

/** What a played run tells the points path: each site's tile, and the groups' order a packed frame keeps (`Layout`). */
export interface PointsRun {
  readonly tileOf: Int32Array;
  readonly groupSites: Int32Array;
}

/**
 * The source of a scene `pointsRefusals` accepted. With `run`, a run streamed in packed frames: every site once, where
 * each frame puts it, and the cell's bonds between them; no site is placed in another image and no atom is added to
 * complete a bond across a face, since a frame's coordinates are its own (`spec/rendering/webgpu.md`).
 */
export function pointsSource(document: SceneDocument, settings: Settings, run?: PointsRun): PointsSource {
  const sites = sitesOf(document);
  const table = document.sites as { symbols?: readonly string[]; symbolOf?: ArrayLike<number> };
  const symbols = table.symbolOf ? [...(table.symbols ?? [])] : [...new Set(sites.symbols())];
  const symbolOf = table.symbolOf ?? Uint8Array.from(sites.symbols(), (symbol) => symbols.indexOf(symbol));
  const positions = sites.coordinates();
  const lattice = document.lattice.matrix;
  const placeOf = (site: number, image: ArrayLike<number>): Vec3 => {
    const shift = cellOffset(lattice, [image[0], image[1], image[2]]);
    return [positions[3 * site] + shift[0], positions[3 * site + 1] + shift[1], positions[3 * site + 2] + shift[2]];
  };

  const homes = run ? { sites: new Uint32Array(0), images: new Int32Array(0) } : movedHomes(document, settings);
  const homeIndex = new Map<number, number>();
  homes.sites.forEach((site, at) => homeIndex.set(site, at));
  const homeOf = (site: number): ArrayLike<number> => {
    const at = homeIndex.get(site);
    return at === undefined ? [0, 0, 0] : homes.images.subarray(3 * at, 3 * at + 3);
  };
  const movedPlaces = new Float32Array(3 * homes.sites.length);
  homes.sites.forEach((site, at) => movedPlaces.set(placeOf(site, homeOf(site)), 3 * at));

  const bonds = bondsOf(document);
  const stretchedOver = settings.stretchedBondThreshold;
  const extraSites: number[] = [];
  const extraImages: number[] = [];
  const extraAt = new Map<string, number>();
  const links: number[] = [];
  const pointAt = (site: number, image: ArrayLike<number>): number => {
    const home = homeOf(site);
    if (home[0] === image[0] && home[1] === image[1] && home[2] === image[2]) return site;
    if (run || !settings.completeBondsAcrossFaces) return -1;
    const key = `${site} ${image[0]} ${image[1]} ${image[2]}`;
    let at = extraAt.get(key);
    if (at === undefined) {
      extraAt.set(key, (at = extraSites.length));
      extraSites.push(site);
      extraImages.push(image[0], image[1], image[2]);
    }
    return sites.length + at;
  };
  const link = (bond: number, start: number, image: ArrayLike<number>): void => {
    const end = bonds.end(bond);
    if (start === end && !image[0] && !image[1] && !image[2]) return;
    const from = homeOf(start);
    const far = pointAt(end, [from[0] + image[0], from[1] + image[1], from[2] + image[2]]);
    if (far >= 0) links.push(start | (bonds.strain(bond) > stretchedOver ? STRETCHED_BIT : 0), far);
    const to = homeOf(end);
    const near = pointAt(start, [to[0] - image[0], to[1] - image[1], to[2] - image[2]]);
    if (near >= 0 && near !== start) links.push(near | (bonds.strain(bond) > stretchedOver ? STRETCHED_BIT : 0), end);
  };
  const isMoved = homes.sites.length ? (site: number): boolean => homeIndex.has(site) : (): boolean => false;
  if (homes.sites.length) {
    for (let bond = 0; bond < bonds.inCell; bond += 1) {
      if (isMoved(bonds.start(bond)) || isMoved(bonds.end(bond))) link(bond, bonds.start(bond), [0, 0, 0]);
    }
  }
  if (!run) for (let bond = bonds.inCell; bond < bonds.length; bond += 1) link(bond, bonds.start(bond), bonds.image(bond));

  const extraPlaces = new Float32Array(3 * extraSites.length);
  extraSites.forEach((site, at) => extraPlaces.set(placeOf(site, extraImages.slice(3 * at, 3 * at + 3)), 3 * at));
  const extraElements = Uint8Array.from(extraSites, (site) => symbolOf[site]);

  const lower: Vec3 = [Infinity, Infinity, Infinity];
  const upper: Vec3 = [-Infinity, -Infinity, -Infinity];
  const widen = (values: ArrayLike<number>): void => {
    for (let at = 0; at < values.length; at += 3) {
      for (let axis = 0; axis < 3; axis += 1) {
        const value = values[at + axis];
        if (value < lower[axis]) lower[axis] = value;
        if (value > upper[axis]) upper[axis] = value;
      }
    }
  };
  widen(positions);
  widen(movedPlaces);
  widen(extraPlaces);
  return {
    document,
    sites: sites.length,
    points: sites.length + extraSites.length,
    positions,
    symbolOf,
    symbols,
    moved: { sites: homes.sites, places: movedPlaces },
    extra: { sites: Uint32Array.from(extraSites), places: extraPlaces, elements: extraElements },
    links: Uint32Array.from(links),
    isMoved,
    stretchedOver,
    motion: run ? { place: orderOf(run.groupSites, sites.length), tileOf: run.tileOf } : null,
    lower,
    upper,
  };
}
