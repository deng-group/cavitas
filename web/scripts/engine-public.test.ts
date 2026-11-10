import { expect, it } from "vitest";

it("exposes the shared services from the studio entry without importing feature adapters", async () => {
  const studio = await import("../dist-lib/index.js");
  for (const name of ["smoother", "correspondence", "TrackedMarkers", "prepareMarker", "resolveAnchor", "markerCopies",
    "markerArrival", "smoothMarkerSeries", "labels", "legend", "categoryLegend"]) expect(typeof studio[name as keyof typeof studio]).toBe("function");
  expect(studio.colormaps.scaleColor("viridis", 0)).toBe("#440154");
});
