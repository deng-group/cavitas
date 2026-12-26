/**
 * The sites a points scene's frame layer reads (`spec/rendering/webgpu.md`, "The points path"): a declined contact's
 * dashes name the two sites they run between, and in a points scene those sites are read from position textures of
 * their own, one texel a site the dashes touch, rather than from the scene's.
 *
 * A points scene's own textures are one texel for a still and, for a played run, its frames packed at eight bytes a
 * site, which the points read from their ring on the card (`points/frames.ts`). A layer reading them would make
 * WebGPU mirror each frame whole as floats, 16 bytes a site: 162 MB a texture at 10.1 M sites, and a decode
 * dispatched over every site, past WebGPU's 65,535 workgroups there. So before each draw the frames the scene's
 * textures hold are written here for the dashes' sites alone, as they are for the sites a layer's shapes are fixed to, decoded from their packing where their floats are not
 * written, and the layer weighs them with the scene's own weights.
 */
import type { Texture } from "three";
import type { CellIndex, SceneDocument, Settings, SitePoints } from "../../types";
import type { FrameStick, HomeOf } from "../shapes";
import { movedHomes } from "./homes";
import { positionsFor, type Packed, type Positions } from "../gl/positions";
import { placedSite } from "../gl/packed-positions";

/** Some of a points scene's sites, in position textures of their own. */
export interface NamedSites {
  /** A site's texel among them. */
  index(site: number): number;
  /** `sites` texels, written from the scene's textures. */
  readonly positions: Positions;
  /** Write each frame the scene's textures hold now and these do not yet. */
  sync(): void;
  dispose(): void;
}
export interface DashSites extends Pick<NamedSites, "positions" | "sync" | "dispose"> {
  /** The sticks as the layer draws them: their sites numbered among the dashes' sites. */
  readonly sticks: FrameStick[];
}

const contentOf = (texture: Texture): string => `${texture.uuid}:${texture.version}:${(texture.userData.written as number | undefined) ?? 0}`;

/** Each listed site's place in the groups' order, read off `groupSites` once. */
function placesOf(groupSites: Int32Array, sites: readonly number[]): Int32Array {
  const wanted = new Map(sites.map((site, at) => [site, at]));
  const places = new Int32Array(sites.length);
  for (let place = 0; place < groupSites.length; place += 1) {
    const at = wanted.get(groupSites[place]);
    if (at !== undefined) places[at] = place;
  }
  return places;
}

/** The sites `sticks` read, numbered among themselves. */
export function dashSites(sticks: readonly FrameStick[], scene: Positions, reference: SitePoints): DashSites {
  const named = namedSites(sticks.flatMap((stick) => [stick.start, stick.end, ...(stick.guideSite === undefined ? [] : [stick.guideSite])]), scene, reference);
  return {
    sticks: sticks.map((stick) => ({ ...stick, start: named.index(stick.start), end: named.index(stick.end),
      ...(stick.guideSite === undefined ? {} : { guideSite: named.index(stick.guideSite) }) })),
    positions: named.positions, sync: named.sync, dispose: named.dispose,
  };
}

/** `named` sites read from `scene`'s textures, standing where `reference` puts them until a frame is written there. */
export function namedSites(named: Iterable<number>, scene: Positions, reference: SitePoints): NamedSites {
  const sites = [...new Set(named)];
  const index = new Map(sites.map((site, at) => [site, at]));
  const own = positionsFor(Math.max(1, sites.length));
  const coordinates = new Float32Array(sites.length * 3);
  sites.forEach((site, at) => coordinates.set(reference.at(site) ?? [0, 0, 0], at * 3));
  own.hold(coordinates);
  const seen: (string | null)[] = [null, null, null, null];
  const places = new WeakMap<Int32Array, Int32Array>();
  const scratch = new Float64Array(3);
  /** A still points scene's textures are one texel: its sites stand where `reference` puts them. */
  const readable = sites.every((site) => site < scene.sites);

  function read(texture: Texture): boolean {
    const data = (texture.image as { data: Float32Array }).data;
    if (!readable) return false;
    const packed = texture.userData.packed as Packed | undefined;
    const pending = packed && Boolean(texture.userData.stale);
    if (!pending && data.length < scene.sites * 4) return false;
    let order = pending ? places.get(packed.layout.groupSites) : undefined;
    if (pending && !order) places.set(packed.layout.groupSites, (order = placesOf(packed.layout.groupSites, sites)));
    sites.forEach((site, at) => {
      if (pending) coordinates.set(placedSite(packed.texels, packed.tiles, packed.layout.tileOf[site], order![at], scratch), at * 3);
      else coordinates.set(data.subarray(site * 4, site * 4 + 3), at * 3);
    });
    return true;
  }

  return {
    index: (site) => index.get(site)!,
    positions: own,
    sync() {
      for (let slot = 0; slot < 4; slot += 1) {
        if (!scene.written[slot]) continue;
        const texture = scene.textures[slot];
        const content = contentOf(texture);
        if (content === seen[slot] || !read(texture)) continue;
        seen[slot] = content;
        own.put(slot, coordinates);
      }
    },
    dispose: () => own.dispose(),
  };
}

const STORED: CellIndex = [0, 0, 0];

/**
 * Where a points scene's sites stand, for its dashes: a played run's in the stored cell, as its points are drawn; a
 * still's as `points/homes.ts` places them, read off the few sites that stand elsewhere. `siteHomes` held a point, an
 * image and every bonded partner a site, about a gigabyte at ten million sites, for a handful of dashes.
 */
export function pointsHomeOf(document: SceneDocument, settings: Settings, played: boolean): HomeOf {
  if (played || !document.declined?.length || !settings.showDeclinedBonds) return () => STORED;
  const { sites, images } = movedHomes(document, settings);
  const moved = new Map<number, CellIndex>();
  sites.forEach((site, at) => moved.set(site, [images[at * 3], images[at * 3 + 1], images[at * 3 + 2]]));
  return (site) => moved.get(site) ?? STORED;
}
