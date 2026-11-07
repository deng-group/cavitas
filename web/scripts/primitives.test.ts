import { describe, expect, it } from "vitest";
import { Object3D } from "three";
import { choose, GPU_TRIANGLE_PIXELS, HIDDEN_PIXELS, standInPixels, twin } from "../src/viewer/gl/primitives";
import { TRIANGLE_PIXELS } from "../src/viewer/gl/stick-quad";

describe("the primitive a group is drawn with", () => {
  const pair = (kind: "points" | "triangle", radius: number) => {
    const root = new Object3D();
    const large = new Object3D();
    const small = new Object3D();
    root.add(large, small);
    twin(large, small, kind, radius);
    return { root, large, small };
  };

  it("is the quad where no stand-in may be used: a GPU, or a perspective camera", () => {
    const { root, large, small } = pair("points", 0.5);
    choose(root, standInPixels(0, true));
    expect([large.visible, small.visible]).toEqual([true, false]);
  });

  it("is a point for an atom whose square fits the largest point, and the quad past it", () => {
    const { root, large, small } = pair("points", 1);
    choose(root, standInPixels(20, true));
    expect([large.visible, small.visible]).toEqual([false, true]);
    choose(root, standInPixels(200, true));
    expect([large.visible, small.visible]).toEqual([true, false]);
  });

  it("is one triangle for a stick under TRIANGLE_PIXELS across, and the quad over it", () => {
    const { root, large, small } = pair("triangle", 1);
    choose(root, standInPixels(TRIANGLE_PIXELS * 0.9, true));
    expect([large.visible, small.visible]).toEqual([false, true]);
    choose(root, standInPixels(TRIANGLE_PIXELS * 1.1, true));
    expect([large.visible, small.visible]).toEqual([true, false]);
  });

  it("is the quad on a GPU for every atom, whatever the sticks are told", () => {
    const atom = pair("points", 0.5);
    for (const bonds of ["auto", "thin-triangle"] as const) {
      choose(atom.root, standInPixels(20, false, bonds));
      expect([atom.large.visible, atom.small.visible]).toEqual([true, false]);
    }
  });

  it("is a triangle on a GPU by default only for a stick under GPU_TRIANGLE_PIXELS, and never under perspective", () => {
    const { root, large, small } = pair("triangle", 1);
    choose(root, standInPixels(0.89, false, "auto"));
    expect([large.visible, small.visible]).toEqual([false, true]);
    for (const pixels of [GPU_TRIANGLE_PIXELS, 1.23, TRIANGLE_PIXELS * 0.9, 0]) {
      choose(root, standInPixels(pixels, false, "auto"));
      expect([large.visible, small.visible]).toEqual([true, false]);
    }
  });

  it("is the thin stick's triangle on a GPU when asked for, and never under perspective", () => {
    const { root, large, small } = pair("triangle", 1);
    choose(root, standInPixels(TRIANGLE_PIXELS * 0.9, false, "thin-triangle"));
    expect([large.visible, small.visible]).toEqual([false, true]);
    choose(root, standInPixels(TRIANGLE_PIXELS * 1.1, false, "thin-triangle"));
    expect([large.visible, small.visible]).toEqual([true, false]);
    choose(root, standInPixels(0, false, "thin-triangle"));
    expect([large.visible, small.visible]).toEqual([true, false]);
  });

  it("is the quad for every stick when told so, even without a GPU", () => {
    const stick = pair("triangle", 1);
    const atom = pair("points", 1);
    choose(stick.root, standInPixels(TRIANGLE_PIXELS * 0.9, true, "quad"));
    choose(atom.root, standInPixels(20, true, "quad"));
    expect([stick.large.visible, stick.small.visible]).toEqual([true, false]);
    expect([atom.large.visible, atom.small.visible]).toEqual([false, true]);
  });

  it("leaves a whole mesh out when its largest row is under HIDDEN_PIXELS, on any machine, and only under orthographic", () => {
    const atoms = pair("points", 1);
    const sticks = pair("triangle", 1);
    for (const software of [true, false]) {
      choose(atoms.root, standInPixels(HIDDEN_PIXELS * 0.9, software));
      choose(sticks.root, standInPixels(HIDDEN_PIXELS * 0.9, software));
      expect([atoms.large.visible, atoms.small.visible, sticks.large.visible, sticks.small.visible]).toEqual([false, false, false, false]);
    }
    choose(atoms.root, standInPixels(HIDDEN_PIXELS * 1.1, false));
    expect([atoms.large.visible, atoms.small.visible]).toEqual([true, false]);
    choose(atoms.root, standInPixels(0, false));
    expect([atoms.large.visible, atoms.small.visible]).toEqual([true, false]);
  });

  it("judges a bond mesh by the group's bond radius, not its thinner lanes", () => {
    const root = new Object3D();
    const large = new Object3D();
    const small = new Object3D();
    root.add(large, small);
    twin(large, small, "triangle", 0.4, 1);
    choose(root, standInPixels(HIDDEN_PIXELS * 1.1, false));
    expect(large.visible || small.visible).toBe(true);
  });
});
