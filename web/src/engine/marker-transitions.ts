import type { Vec3 } from "../types";
import { ease } from "../viewer/blend";
import { markerArrival } from "./marker-arrival";
import type { MarkerDrawing } from "./marker-follower";

export interface MarkerMove { id: string; shift: Vec3; radius: number; was: number }
/** Independent answer-to-answer transitions. Matching policy is supplied before this controller runs. */
export class MarkerTransitions<D extends MarkerDrawing> {
  readonly births = new Map<string, number>();
  moves: MarkerMove[] = [];
  back = 0;
  began = 0;
  duration = 0;
  arrivals = 0;
  leaving: { drawn: D; began: number; duration: number; alpha: number; factor: number }[] = [];
  private indexedMoves: MarkerMove[] | null = null;
  private byId = new Map<string, MarkerMove>();
  constructor(private readonly discard: (drawn: D) => void, private readonly flush: () => void) {}

  depart(drawn: Map<string, D>, matched: ReadonlySet<string>, now: number, duration: number): void {
    for (const [id, marker] of drawn) {
      if (matched.has(id)) continue;
      const entry = { drawn: marker, began: now, duration,
        alpha: markerArrival(marker.bornAt, now, this.arrivals), factor: 1 };
      for (const tag of marker.labels.tags) tag.arrival = () => entry.alpha * entry.factor;
      this.leaving.push(entry);
      drawn.delete(id);
    }
  }
  tick(drawn: ReadonlyMap<string, D>, now: number): boolean {
    this.back = this.duration > 0 ? 1 - ease(Math.min(1, (now - this.began) / this.duration)) : 0;
    for (const move of this.moves) {
      const marker = drawn.get(move.id);
      if (!marker) continue;
      marker.layer.root.position.set(...move.shift.map(value => value * this.back) as Vec3);
      marker.labels.root.position.copy(marker.layer.root.position);
      marker.layer.swell(this.radius(move) - move.radius);
    }
    let more = this.back > 0 && this.moves.length > 0;
    for (const marker of drawn.values()) {
      const factor = markerArrival(marker.bornAt, now, this.arrivals);
      marker.layer.fade(factor);
      more ||= factor < 1;
    }
    this.leaving = this.leaving.filter(entry => {
      entry.factor = Math.max(0, 1 - (now - entry.began) / entry.duration);
      entry.drawn.layer.fade(entry.alpha * entry.factor);
      if (entry.factor > 0) return true;
      this.discard(entry.drawn);
      return false;
    });
    this.flush();
    return more || this.leaving.length > 0;
  }
  snapshot(id: string, center: Vec3): { center: Vec3; radius: number } | null {
    if (this.indexedMoves !== this.moves) {
      this.indexedMoves = this.moves;
      this.byId = new Map(this.moves.map(move => [move.id, move]));
    }
    const move = this.byId.get(id);
    return move ? { center: center.map((value, axis) => value + move.shift[axis] * this.back) as Vec3,
      radius: this.radius(move) } : null;
  }
  clearLeaving(): void {
    for (const entry of this.leaving) this.discard(entry.drawn);
    this.leaving = [];
  }
  private radius(move: MarkerMove): number {
    return Math.cbrt(move.radius ** 3 + this.back * (move.was ** 3 - move.radius ** 3));
  }
}
