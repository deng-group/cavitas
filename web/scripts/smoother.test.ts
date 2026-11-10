import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { smoother, type SmootherOptions } from "../src/engine/smoother";

const fixture = JSON.parse(readFileSync(new URL("../../tests/data/smoother-vectors.json", import.meta.url), "utf8")) as {
  vectors: (SmootherOptions & { name: string; values: number[]; expected: number[] })[];
};

describe("shared independent dense smoother oracle", () => {
  for (const vector of fixture.vectors) {
    it(vector.name, () => {
      const original = [...vector.values];
      const actual = smoother(vector.values, vector);
      expect(actual.length).toBe(vector.expected.length);
      vector.expected.forEach((value, at) => expect(Math.abs(actual[at] - value), `sample ${at}`).toBeLessThanOrEqual(1e-9));
      expect(vector.values).toEqual(original);
      expect(actual).not.toBe(vector.values);
    });
  }
});

describe("smoother input contract", () => {
  it("rejects nonfinite samples, invalid weights and invalid penalties, including when disabled", () => {
    for (const values of [[NaN], [Infinity]]) expect(() => smoother(values, { damping: 0 })).toThrow(RangeError);
    for (const weights of [[0], [-1], [NaN], [Infinity], []]) {
      expect(() => smoother([1], { damping: 10, weights })).toThrow(RangeError);
    }
    for (const damping of [-1, NaN, Infinity, 1e100]) expect(() => smoother([1], { damping })).toThrow(RangeError);
    for (const penaltyFactor of [0, -1, NaN, Infinity]) {
      expect(() => smoother([1], { damping: 10, penaltyFactor })).toThrow(RangeError);
    }
  });
});
