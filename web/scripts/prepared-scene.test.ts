import { expect, it } from "vitest";
import type { DataTexture } from "three";
import { adoptPreparedScene, preparedScene, type PreparedScene } from "../src/viewer/gl/prepared-scene";
import { preparedRows, type PreparedRows } from "../src/viewer/gl/prepared-rows";
import { bondMesh, letGoRows } from "../src/viewer/gl/instances";
import { cylinderMaterial } from "../src/viewer/gl/imposters";
import type { BondRow } from "../src/viewer/rows";
import type { SceneDocument, Settings } from "../src/types";

const settings = { atomScale: 0.5 } as unknown as Settings;
const rowsOf = (length: number, texels: number): PreparedRows => ({ length, texels: new Float32Array(texels) });

// A file opened again beside its own tab once asked the shared rows for what the first tab's card had taken, and stayed blank.
it("is given to panes while its rows are on the page, and to none once a card holds them", () => {
  const document = {} as SceneDocument;
  const atoms = rowsOf(2, 24), sticks = rowsOf(1, 28);
  adoptPreparedScene(document, { settings: JSON.stringify(settings), groups: [], cells: [], rows: [{ atoms, sticks, mixed: false }], geometry: {} as PreparedScene["geometry"] });
  expect(preparedScene(document, settings)).toBeDefined();
  expect(preparedScene(document, { atomScale: 1 } as unknown as Settings)).toBeUndefined();
  atoms.texels = undefined;
  expect(preparedScene(document, settings)).toBeUndefined();
});

it("keeps for a pane already built the rows another lets go before it draws them", () => {
  const shared = rowsOf(1, 28);
  shared.texels![0] = 7;
  const textureOf = () => (bondMesh(preparedRows<BondRow>(shared), cylinderMaterial()).material as unknown as { uniforms: { instanceRows: { value: DataTexture } } }).uniforms.instanceRows.value;
  const first = textureOf(), second = textureOf();
  expect((first.image.data as Float32Array)[0]).toBe(7);
  letGoRows(first);
  expect(shared.texels).toBeUndefined();
  expect((second.image.data as Float32Array)[0]).toBe(7);
});
