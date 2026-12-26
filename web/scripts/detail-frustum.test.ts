import { expect, it } from "vitest";
import { Box3, Frustum, Matrix4, OrthographicCamera, PerspectiveCamera, Sphere, Vector3 } from "three";
import { everyBrickWithin, frustumLevelsMatch } from "../src/viewer/gl/detail-frustum";

for (const kind of ["triclinic", "disordered"]) for (const projection of ["perspective", "orthographic"]) {
  it(`matches a fresh sphere oracle for ${kind} bricks with ${projection} cameras and periodic offsets`, () => {
    const bounds = new Float32Array(80 * 6);
    for (let i = 0; i < 80; i++) {
      const x = kind === "triclinic" ? (i % 8) * 8 + Math.floor(i / 8) * 2 : Math.sin(i * 21.37) * 40;
      const y = kind === "triclinic" ? Math.floor(i / 8) * 7 : Math.cos(i * 7.13) * 35;
      const z = Math.sin(i) * 12;
      bounds.set([x, y, z, x + 4, y + 6, z + 3], i * 6);
    }
    const ctx = { siteBounds: bounds, brickSite: Array.from({length:160}, (_,i)=>i%80), brickOffset: Array.from({length:160}, (_,i)=>i<80?0:1), offsets: [[0,0,0],[80,15,-8]] as [number,number,number][], brickReach: Array(160).fill(1.25) };
    const camera = projection === "perspective" ? new PerspectiveCamera(35,1.4,1,500) : new OrthographicCamera(-45,45,35,-35,1,500);
    const sphere = new Sphere();
    for (let step = 0; step < 20; step++) {
      camera.position.set(50 + 130*Math.sin(step/8),30,130*Math.cos(step/8)); camera.lookAt(35,20,0); camera.updateMatrixWorld();
      const frustum = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
      const levels = Uint8Array.from(ctx.brickSite, (site,brick) => {
        const at=site*6;
        const box=new Box3(new Vector3(...bounds.subarray(at,at+3)),new Vector3(...bounds.subarray(at+3,at+6)));
        box.getBoundingSphere(sphere); sphere.center.add(new Vector3(...ctx.offsets[ctx.brickOffset[brick]])); sphere.radius+=1.25+4;
        return Number(frustum.intersectsSphere(sphere));
      });
      expect(frustumLevelsMatch(ctx,frustum,levels,4)).toBe(true);
      const changed=levels.slice(); changed[step]^=1;
      expect(frustumLevelsMatch(ctx,frustum,changed,4)).toBe(false);
    }
  });
}

it("rejects changed topology and handles empty brick bounds without retaining stale visible levels", () => {
 const ctx={siteBounds:Float32Array.of(Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity),brickSite:[0],brickOffset:[0],offsets:[[0,0,0]] as [number,number,number][],brickReach:[1]};
 const f=new Frustum();
 expect(frustumLevelsMatch(ctx,f,Uint8Array.of(0),4)).toBe(true);
 expect(frustumLevelsMatch(ctx,f,Uint8Array.of(1),4)).toBe(false);
 expect(frustumLevelsMatch(ctx,f,new Uint8Array(0),4)).toBe(false);
});

it("says every brick of a repeat is within only when each one is, from its cell and its offsets", () => {
  const bounds = new Float32Array(20 * 6);
  for (let i = 0; i < 20; i++) bounds.set([i % 4 * 5, Math.floor(i / 4) * 5, i % 3 * 6, i % 4 * 5 + 4, Math.floor(i / 4) * 5 + 3, i % 3 * 6 + 5], i * 6);
  const offsets = Array.from({ length: 64 }, (_, i) => [i % 4 * 25, Math.floor(i / 4) % 4 * 25, Math.floor(i / 16) * 25] as [number, number, number]);
  const brickSite = offsets.flatMap(() => Array.from({ length: 20 }, (_, i) => i)), brickOffset = offsets.flatMap((_, at) => Array.from({ length: 20 }, () => at));
  const ctx = { siteBounds: bounds, offsets, brickSite, brickOffset, brickReach: brickSite.map((site) => 1 + site % 5) };
  const said = { within: 0, not: 0 };
  for (let step = 0; step < 60; step++) {
    const camera = new PerspectiveCamera(35, 1.4, 1, 900);
    camera.position.set(50 + 250 * Math.sin(step / 5), 40 + step, 50 + 250 * Math.cos(step / 5)); camera.lookAt(50 + step % 7 * 12, 50, 50); camera.updateMatrixWorld();
    const frustum = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const within = everyBrickWithin(ctx, frustum, 1 + 4);
    if (within) expect(frustumLevelsMatch(ctx, frustum, new Uint8Array(brickSite.length).fill(1), 4)).toBe(true);
    said[within ? "within" : "not"] += 1;
  }
  expect(said.within).toBeGreaterThan(5);
  expect(said.not).toBeGreaterThan(5);
});
