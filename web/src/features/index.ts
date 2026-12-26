/** The features cavitas comes with: the one place its own code names them (`scripts/engine-boundary.mjs`). */
import { addFeature, isRunning } from "../feature/registry";
import type { Feature } from "../feature/types";
import type { TileName } from "../feature/tile-names";
import type { Runtime } from "../state/runtime";
import { bio } from "./bio";
import { cavity } from "./cavity";

/** Cavity with the name its tile had before it was a feature: scenes, hosts and remembered panels still ask for the page by it. */
const BUILT_IN: readonly { feature: Feature; tile?: TileName }[] = [{ feature: cavity, tile: "cavities" }, { feature: bio }];

/** Run them in a viewer, before its first picture. Nothing happens in one that has them. */
export function startBuiltIn(runtime: Runtime): void {
  for (const { feature, tile } of BUILT_IN) if (!isRunning(runtime, feature.id)) void addFeature(runtime, feature, tile).catch((error: Error) => console.error(error));
}
