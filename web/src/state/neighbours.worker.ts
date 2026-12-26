/** Looks for the neighbours of a frame's atoms off the page's thread (`neighbours.ts` asks), one question after another. */
import { neighboursWithin, type Neighbours } from "../lib/neighbours";

export interface NeighbourQuestion {
  id: number;
  positions: Float32Array;
  cell: number[][];
  distance: number;
  centres?: ArrayLike<number>;
}
export type NeighbourAnswer = { id: number; found: Neighbours } | { id: number; failed: string };

const post = (self as unknown as { postMessage(message: NeighbourAnswer, transfer?: Transferable[]): void }).postMessage.bind(self);

self.onmessage = ({ data: { id, positions, cell, distance, centres } }: MessageEvent<NeighbourQuestion>) => {
  try {
    const found = neighboursWithin(positions, cell, distance, centres);
    post({ id, found }, [found.starts.buffer, found.sites.buffer, found.images.buffer, found.distances.buffer]);
  } catch (error) {
    post({ id, failed: error instanceof Error ? error.message : String(error) });
  }
};
