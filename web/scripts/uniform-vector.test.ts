import { Color, Vector3, Vector4 } from "three";
import { expect, it } from "vitest";
import { vector } from "../src/viewer/gpu/uniform-vector";
import type { Uniforms } from "../src/viewer/gpu/drawer-context";

const holding = (value: unknown): Uniforms => ({ lightDirection: { value } }) as Uniforms;

it("reads a vector uniform however it is held", () => {
  expect(vector(holding(new Vector3(1, 2, 3)), "lightDirection", 3)).toEqual([1, 2, 3]);
  expect(vector(holding(new Vector4(1, 2, 3, 4)), "lightDirection", 3)).toEqual([1, 2, 3]);
  expect(vector(holding(new Color(0.25, 0.5, 1)), "lightDirection", 3)).toEqual([0.25, 0.5, 1]);
  expect(vector(holding([1, 2, 3]), "lightDirection", 3)).toEqual([1, 2, 3]);
  expect(vector(holding(Float32Array.of(1, 2, 3)), "lightDirection", 4)).toEqual([1, 2, 3, 0]);
});

it("reads zeros where the material has no such uniform", () => {
  expect(vector({}, "lightDirection", 3)).toEqual([0, 0, 0]);
  expect(vector(holding(null), "lightDirection", 3)).toEqual([0, 0, 0]);
});

it("names a uniform it cannot read", () => {
  for (const value of [{ x: 1, y: 2, z: 3 }, 1, "1,2,3", [], ["1", "2"]])
    expect(() => vector(holding(value), "lightDirection", 3)).toThrow('the uniform "lightDirection"');
});
