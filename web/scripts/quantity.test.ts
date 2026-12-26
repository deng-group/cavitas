/** The line above a plot names its y axis and unit, for a layer's chart as for the energy's (`panels/Quantity.tsx`). */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AxisTitle } from "../src/panels/Quantity";
import type { Quantity } from "../src/state/properties";

const words = (quantity: Quantity, relative = false) => renderToStaticMarkup(createElement(AxisTitle, { quantity, relative })).replace(/<[^>]*>/g, "");

describe("the title of a plot's y axis", () => {
  it("is the label and its unit", () => {
    expect(words({ symbol: "MSD", unit: "Å²" })).toBe("MSD (Å²)");
    expect(words({ symbol: "E", unit: "eV" }, true)).toBe("ΔE (eV)");
  });

  it("is the label alone when there is no unit", () => {
    expect(words({ symbol: "Order", unit: "" })).toBe("Order");
  });
});
