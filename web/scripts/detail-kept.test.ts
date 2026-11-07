import { describe, expect, it } from "vitest";
import { Object3D, OrthographicCamera } from "three";
import { detailFor, LEVEL } from "../src/viewer/gl/detail";
import { sphereMaterial } from "../src/viewer/gl/imposters";
import { atomMesh } from "../src/viewer/gl/instances";
import { positionsFor } from "../src/viewer/gl/positions";
import type { AtomRow } from "../src/viewer/rows";

/**
 * A row of loose bricks, too sparse to bury anything, a camera seeing only the first part of it: the plan leaves the
 * rest out by the frustum. Played under a still camera, the plan holds while the atoms move a little and is made again
 * once a brick's box moves past its margin, or a camera move changes frustum membership.
 */
describe("a plan kept while its visible bricks remain valid", () => {
  const reference: [number, number, number][] = [];
  for (let x = 0; x < 200; x += 4) reference.push([x, 0, 0]);
  const tiles = Int32Array.from(reference, ([x]) => Math.floor(x / 8));

  function scene() {
    const positions = positionsFor(reference.length);
    positions.hold(Float32Array.from(reference.flat()));
    const detail = detailFor(Float64Array.from(reference.flat()), positions, new Object3D(), tiles);
    const atoms: AtomRow[] = reference.map((_, site) => ({ site, offset: [0, 0, 0] as const, radius: 0.5, color: 0x808080, alpha: 1 }));
    const mesh = atomMesh(atoms, sphereMaterial());
    const group = detail.group(1);
    group.atoms(atoms, [mesh]);
    let plans = 0;
    let levels: Uint8Array | null = null;
    detail.onPlan = (drawn) => {
      plans += 1;
      levels = drawn && Uint8Array.from(drawn);
    };
    const camera = new OrthographicCamera(-20, 20, 20, -20, 1, 1000);
    camera.position.set(20, 0, -100);
    camera.lookAt(20, 0, 0);
    camera.updateMatrixWorld();
    const plan = (height = 400) => detail.plan({ camera, height, budget: 1, floor: 1 });
    const move = (shift: number) => positions.hold(Float32Array.from(reference.flatMap(([x, y, z]) => [x + shift, y, z])));
    /** How often the row list on the card was written. */
    const listWrites = () => ((mesh.material as { uniforms: { rowList: { value: { version: number } | null } } }).uniforms.rowList.value?.version ?? 0);
    return { plan, move, camera, group, mesh, plans: () => plans, levels: () => levels, listWrites };
  }

  it("leaves out by the frustum what the camera does not see, and once the atoms move plans once while they move under a quarter of its margin", () => {
    const { plan, move, plans, levels } = scene();
    const first = plan();
    expect(first.full).toBe(false);
    expect(levels()![tiles[reference.length - 1]]).toBe(LEVEL.NONE);
    // Made at rest, exactly; the first motion plans again with the margin, which then holds.
    move(0.2);
    const moving = plan();
    for (const shift of [0.5, 0.9, 0.3, 1.1]) {
      move(shift);
      expect(plan()).toBe(moving);
    }
    expect(plans()).toBe(2);
  });

  it("replans for moved boxes and changed visibility, reusing rows across a camera move that keeps the same bricks", () => {
    const { plan, move, camera, plans, listWrites } = scene();
    plan();
    move(0.1);
    plan();
    const written = listWrites();
    move(1.5);
    plan();
    expect(plans()).toBe(3);
    expect(listWrites()).toBe(written);
    camera.position.x += 1;
    camera.updateMatrixWorld();
    plan();
    expect(plans()).toBe(3);
    expect(listWrites()).toBe(written);
    // Tiles are 8 Å wide. The 1 Å camera shift above leaves the next sphere outside;
    // another whole tile crosses that boundary and must change the selection.
    camera.position.x += 8;
    camera.updateMatrixWorld();
    plan();
    expect(plans()).toBe(4);
    expect(listWrites()).toBeGreaterThan(written);
  });
  for (const change of ["height", "opacity", "visibility"]) it(`replans after ${change} changes even when camera membership is unchanged`, () => {
    const {plan,move,camera,group,mesh,plans}=scene();
    plan(); move(0.1); const kept=plan();
    camera.position.x+=0.1; camera.updateMatrixWorld();
    expect(plan()).toBe(kept); expect(plans()).toBe(2);
    if(change==="opacity") group.opacity(0.5);
    if(change==="visibility") mesh.visible=false;
    plan(change==="height"?500:400);
    expect(plans()).toBe(3);
  });

});
