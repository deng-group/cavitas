import type { MemberOptions } from "../shell/protocol";
import type { SceneDocument, SelectionManifest } from "../types";
import type { ChangingRun } from "../workspace/types";

/**
 * A run whose cell changes, as a viewer carries it: a set of whole scenes, one a frame, the first in hand and every
 * other asked of the host when the playhead reaches it. So the left list, the rail and the links step it as they
 * step any run, and nothing of it is drawn at a foot of its own. `dress` marks each scene as a frame of its run.
 */
export function changingRun(scene: SceneDocument, run: ChangingRun, dress: (frame: SceneDocument, index: number, damping?: number) => SceneDocument):
  { selection: SelectionManifest; member(frame: number, options?: MemberOptions): Promise<SceneDocument> } {
  const count = Math.max(1, Math.trunc(run.count));
  return {
    selection: {
      query: "", of: null, value: null, sort: null,
      items: Array.from({ length: count }, (_, index) => ({ name: "", title: `Frame ${index + 1}`, formula: "", values: {} })),
      documents: Array.from({ length: count }, (_, index) => (index === 0 ? dress(scene, 0) : null)) as SceneDocument[],
    },
    member: (frame, options) => run.scene(frame, options).then((document) => dress(document, frame, options?.cellDamping)),
  };
}
