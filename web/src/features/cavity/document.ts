/** The parts of a scene that hold its cavities, by the names the saved scene gives them. */
import type { SceneDocument } from "../../feature/public";

export type { SceneDocument };
export type Vec3 = [number, number, number];
export type CavityDocument = SceneDocument["cavities"][number];
export type CavityTrackDocument = NonNullable<NonNullable<SceneDocument["frames"]>["cavityTrack"]>;
export type TrackedCavityDocument = NonNullable<CavityTrackDocument["frames"][number]>[number];
export type CavityOverride = NonNullable<SceneDocument["cavityOverrides"]>[string];
