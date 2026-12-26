import { createRuntime, type Runtime } from "../src/state/runtime";
import type { SceneDocument } from "../src/types";

export const SITES = 3;

/** A cubic cell of `edge` with three atoms, each frame moving every atom by a tenth of an ångström along x. */
export function scene(edge = 10, extra: Partial<SceneDocument> = {}): SceneDocument {
  const points = [[1, 1, 1], [2, 2, 2], [3, 3, 3]];
  return {
    version: 6, title: "", repeat: [1, 1, 1], style: {}, guestIndices: [], guests: [], bonds: [], crossBonds: [], copies: [], cavities: [],
    lattice: { matrix: [[edge, 0, 0], [0, edge, 0], [0, 0, edge]], inverse: [[1 / edge, 0, 0], [0, 1 / edge, 0], [0, 0, 1 / edge]], lengths: [edge, edge, edge], angles: [90, 90, 90], volume: edge ** 3 },
    sites: points.map((cartesian, at) => ({ symbol: ["Cu", "O", "H"][at], cartesian, fractional: cartesian.map((value) => value / edge) })),
    ...extra,
  } as unknown as SceneDocument;
}

export function framesOf(count: number, extra: object = {}): SceneDocument["frames"] {
  const positions = new Float32Array(count * SITES * 3);
  for (let frame = 0; frame < count; frame += 1) for (let site = 0; site < SITES; site += 1) positions.set([site + 1 + frame / 10, site + 1, site + 1], (frame * SITES + site) * 3);
  return { count, sites: SITES, positions, labels: [], fps: 10, autoplay: false, movingFramework: true, ...extra } as SceneDocument["frames"];
}

export function viewer(document: SceneDocument, boot: Record<string, unknown> = {}): Runtime {
  return createRuntime({ __CAVITAS_SCENE__: document, __CAVITAS_LIBRARY__: true, ...boot });
}
