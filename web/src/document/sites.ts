/**
 * The one way the page reads a scene's atoms, whatever form they arrived in.
 *
 * A document carries its sites either as records (`SiteDocument[]`, every
 * scene written before version 10 and every test fixture) or as a table of
 * columns (`SiteTable`, a large scene). Feature code never indexes either:
 * it asks `sitesOf(document)`, so a million-site scene is never held as a
 * million objects. A point handed back by `cartesian` or `fractional` is the
 * caller's to read, never to write: for records it is the document's own.
 */
import type { Floats, SceneDocument, SiteDocument, SitePoints, SiteTable, Vec3 } from "../types";
import { packedSiteTable } from "./codec";

export interface Sites {
  readonly length: number;
  symbol(site: number): string;
  cartesian(site: number): Vec3;
  fractional(site: number): Vec3;
  /** Every site's cartesian point, in site order: shared, never to be written. */
  cartesians(): Vec3[];
  /** Every site's cartesian point by index, with no list of them made for a table. */
  points(): SitePoints;
  /** Every site's cartesian point as `x y z` at `3 × site`: a table's own column, never to be written. */
  coordinates(): Floats;
  /** Every site's element, in site order. */
  symbols(): string[];
}

const known = new WeakMap<object, Sites>();

export function sitesOf(document: Pick<SceneDocument, "sites">): Sites {
  const stored = document.sites;
  let sites = known.get(stored);
  if (!sites) known.set(stored, (sites = isTable(stored) ? tableSites(packedSiteTable(stored) ?? stored) : recordSites(stored)));
  return sites;
}

export function isTable(sites: SceneDocument["sites"]): sites is SiteTable {
  return !Array.isArray(sites);
}

function recordSites(records: readonly SiteDocument[]): Sites {
  return {
    length: records.length,
    symbol: (site) => records[site].symbol,
    cartesian: (site) => records[site].cartesian,
    fractional: (site) => records[site].fractional,
    cartesians: () => records.map((record) => record.cartesian),
    points: () => records.map((record) => record.cartesian),
    coordinates: () => {
      const column = new Float64Array(3 * records.length);
      records.forEach((record, site) => column.set(record.cartesian, 3 * site));
      return column;
    },
    symbols: () => records.map((record) => record.symbol),
  };
}

const point = (column: Floats, site: number): Vec3 => [column[3 * site], column[3 * site + 1], column[3 * site + 2]];

/** The points `x y z` at `3 × site` of `column`, read there: no list of them is made. */
export function pointsIn(column: Floats, length = column.length / 3): SitePoints {
  return { length, at: (site) => (site < length ? point(column, site) : undefined), column };
}

function tableSites(table: SiteTable): Sites {
  // Built once and shared, as a document of records shares its own points:
  // every caller building its own list was a million points per caller. Built
  // only for a reader that wants a list: the ones a large scene goes through
  // read `points()` or `coordinates()`, and no point is kept per site.
  let listed: Vec3[] | null = null;
  return {
    length: table.count,
    symbol: (site) => table.symbols[table.symbolOf[site]],
    cartesian: (site) => point(table.cartesian, site),
    fractional: (site) => point(table.fractional, site),
    cartesians: () => (listed ??= Array.from({ length: table.count }, (_, site) => point(table.cartesian, site))),
    points: () => pointsIn(table.cartesian, table.count),
    coordinates: () => table.cartesian,
    symbols: () => Array.from(table.symbolOf, (index) => table.symbols[index]),
  };
}

/** Call `visit` with every site index of `document`, in order. */
export function forEachSite(document: Pick<SceneDocument, "sites">, visit: (site: number) => void): void {
  const count = sitesOf(document).length;
  for (let site = 0; site < count; site += 1) visit(site);
}

/**
 * The document's sites standing at `coordinates` instead, in the form they
 * came in: a table shares its symbols and fractional column, records are
 * copied with the new points. A site with no coordinate keeps its own.
 */
export function sitesAt(document: Pick<SceneDocument, "sites">, coordinates: readonly Vec3[]): SceneDocument["sites"] {
  const stored = document.sites;
  if (!isTable(stored)) return stored.map((site, index) => ({ ...site, cartesian: coordinates[index] ?? site.cartesian }));
  const cartesian = stored.cartesian.slice();
  coordinates.forEach((point, site) => {
    if (point && site < stored.count) cartesian.set(point, 3 * site);
  });
  return { ...stored, cartesian };
}
