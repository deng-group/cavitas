import type { RegionGridDocument } from "../../types";
import type { RegionOutline } from "./region-outline";
/** One drawn frame's regions: the grid, and per region number (from 1) its colour, or null for one not drawn. */
export interface RegionFrame {
  grid: RegionGridDocument;
  colors: (string | null)[];
  /** Per region number (from 1), its opacity; a hidden region is null in `colors`. */
  opacities?: number[];
  /** Per region number (from 1), the cavity it is, so a region on one frame of a step and not the other fades. */
  labels?: (string | null)[];
}

/** The regions of a scene: one frame's, or every frame's of a followed sequence (null where a frame has none). */
export interface RegionVolume {
  matrix: number[][];
  /** Fractional origin of the crop over the infinitely periodic field. */
  origin?: readonly number[];
  /** Cartesian half-space n·x <= n·point, applied to the whole periodic crop. */
  cut?: { normal: readonly number[]; point: readonly number[] } | null;
  frames: (RegionFrame | null)[];
  /** Every cell the regions are drawn in: its offset (Cartesian Å) and how strongly they are drawn there (1 in the
   * stored cell, less in a faded neighbouring cell). */
  cells: { offset: number[]; opacity: number }[];
  /** How the regions are outlined on the screen, as a drawing outlines a 3-D shape; null or undefined, not at all. */
  outline?: RegionOutline | null;
  /**
   * The regions turned inside out, in this colour: the cell is drawn solid wherever no drawn region is, so each region
   * is an empty channel through it (the cavities' "channels" mode). Undefined draws the regions themselves.
   */
  inverse?: { color: string; opacity: number };
  /** Two frames mixed straight, without the curve's smoothing through time, so a step lands exactly on the second. */
  direct?: boolean;
}

