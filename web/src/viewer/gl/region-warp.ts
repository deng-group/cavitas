import { Vector3, type Data3DTexture } from "three";
import type { FrameworkRide } from "../framework-ride";
import type { FramePose } from "../frame-pose";
import { fieldTexture } from "./region-textures";

/**
 * How far the regions' walls stand from where they were searched, for the picture on screen: one small texture over the cell, a byte an axis, which the march reads to find where a point of the moving framework was in the field (`atRest`, `region-sampling.ts`).
 *
 * The moves are linear in the atoms' own, so blending the frames' moves by the atoms' weights is the move of the blended atoms: the walls are on the atoms' curve exactly, and the field itself is neither made again nor blurred.
 */
export class RegionWarp {
  readonly texture = { value: fieldTexture() as Data3DTexture };
  /** What one count of a byte stands for along each cell axis, fractional; zero reads nothing. */
  readonly scale = { value: new Vector3() };
  private ride: FrameworkRide | null = null;
  private key = "";
  private sum = new Float32Array(0);

  place(ride: FrameworkRide | null, pose: FramePose): void {
    if (!ride) {
      this.ride = null;
      this.key = "";
      this.scale.value.set(0, 0, 0);
      return;
    }
    const drawn = pose.drawn();
    const key = `${pose.revision}:${[...drawn].join(";")}`;
    if (this.ride === ride && this.key === key) return;
    this.ride = ride;
    this.key = key;
    const [n0, n1, n2] = ride.shape;
    const size = 3 * n0 * n1 * n2;
    if (this.sum.length !== size) this.sum = new Float32Array(size);
    const sum = this.sum;
    const moves: { walls: Float32Array; weight: number }[] = [];
    for (const [frame, weight] of drawn) {
      const walls = ride.walls(frame);
      if (walls) moves.push({ walls, weight });
    }
    let first = 0, second = 0, third = 0;
    if (moves.length) for (let at = 0; at < size; at += 3) {
      let x = 0, y = 0, z = 0;
      for (const { walls, weight } of moves) {
        x += weight * walls[at];
        y += weight * walls[at + 1];
        z += weight * walls[at + 2];
      }
      sum[at] = x;
      sum[at + 1] = y;
      sum[at + 2] = z;
      if (Math.abs(x) > first) first = Math.abs(x);
      if (Math.abs(y) > second) second = Math.abs(y);
      if (Math.abs(z) > third) third = Math.abs(z);
    }
    const furthest = [first, second, third];
    this.scale.value.set(first / 127, second / 127, third / 127);
    if (!furthest.some(Boolean)) return;
    let texture = this.texture.value;
    if (texture.image.width !== n2 || texture.image.height !== n1 || texture.image.depth !== n0) {
      texture.dispose();
      this.texture.value = texture = fieldTexture();
      texture.image = { data: new Uint8Array(4 * n0 * n1 * n2), width: n2, height: n1, depth: n0 };
    }
    const bytes = texture.image.data as Uint8Array;
    const [countsX, countsY, countsZ] = furthest.map(far => (far ? 127 / far : 0));
    // A byte is its number cut short, so a half more rounds it.
    for (let at = 0, texel = 0; at < size; at += 3, texel += 4) {
      bytes[texel] = sum[at] * countsX + 128.5;
      bytes[texel + 1] = sum[at + 1] * countsY + 128.5;
      bytes[texel + 2] = sum[at + 2] * countsZ + 128.5;
    }
    texture.needsUpdate = true;
  }

  dispose(): void {
    this.texture.value.dispose();
  }
}
