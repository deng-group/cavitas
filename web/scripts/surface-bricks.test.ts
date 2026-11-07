import { describe, expect, it } from "vitest";
import { surfaceBricks } from "../src/viewer/gpu/surface-bricks";

describe("conservative surface brick bounds", () => {
  it("includes both sides of the filter footprint, also on partial bricks", () => {
    const shape = [19, 10, 9] as const;
    const data = new Uint8Array(shape[0] * shape[1] * shape[2] * 4);
    const set = (x: number, y: number, z: number, value: number) => data[((z * shape[1] + y) * shape[0] + x) * 4] = value;
    set(8, 4, 3, 255); set(15, 9, 8, 199); set(18, 0, 0, 127);
    const { high, size } = surfaceBricks(data, shape, false);
    const at = (x: number, y: number, z: number) => high[(z * size[1] + y) * size[0] + x];
    expect(size).toEqual([3, 2, 2]);
    expect(at(0, 0, 0)).toBe(255); expect(at(1, 0, 0)).toBe(255);
    expect(at(2, 1, 1)).toBe(199); // The y/z=-1 halo wraps to y=9,z=8, so the x=15 value belongs here too.
    expect(at(2, 0, 0)).toBe(199);
  });
  it("bounds periodic trilinear/tetrahedral samples with negative cubic weights", () => {
    const shape = [17, 13, 11] as const;
    const data = Uint8Array.from({length: shape[0]*shape[1]*shape[2]*4}, (_,i) => (i*73+(i>>5)*29)%256);
    const {low, high, size} = surfaceBricks(data, shape, true);
    const weights = [-0.08,0.64,0.52,-0.08];
    for(let n=0;n<200;n++) {
      const f = [((n*17)%199)/199,((n*37)%197)/197,((n*71)%193)/193];
      const cell = f.map((v,axis)=>Math.floor(v*shape[axis]/8));
      const brick = ((cell[2]*size[1]+cell[1])*size[0]+cell[0])*4;
      const bound = weights.reduce((sum,w,c)=>sum+w*(w<0?low[brick+c]:high[brick+c]),0);
      const p=f.map((v,axis)=>v*shape[axis]-0.5), base=p.map(Math.floor), frac=p.map((v,axis)=>v-base[axis]);
      let sample=0;
      for(let corner=0;corner<8;corner++) {
        const q=base.map((v,axis)=>((v+((corner>>axis)&1))%shape[axis]+shape[axis])%shape[axis]);
        const weight=frac.reduce((v,t,axis)=>v*((corner>>axis)&1?t:1-t),1);
        const offset=((q[2]*shape[1]+q[1])*shape[0]+q[0])*4;
        sample+=weight*weights.reduce((sum,w,c)=>sum+w*data[offset+c],0);
      }
      expect(sample).toBeLessThanOrEqual(bound+1e-9);
    }
  });
});
