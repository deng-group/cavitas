import type { Runtime } from "../state/runtime";

const grouped = new WeakSet<Runtime>();

/** Say this scene is a page of a link group (`link/group-member.ts`). */
export function markLinkGroup(runtime: Runtime): void {
  grouped.add(runtime);
}

/** Whether this scene is a page of a link group, whose frames are stepped by the group's playhead. */
export function inLinkGroup(runtime: Runtime): boolean {
  return grouped.has(runtime);
}
