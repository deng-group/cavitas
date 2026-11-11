/** The viewer's fingers: two or more pan with their centre and zoom with their spread, and a twist past the viewer's threshold rolls; lifting to one finger turns again. */
import { measure, rollFor } from "../../viewer/controls-gestures";
import type { Gesture } from "../api";

const api = cavitasEmbed;
function fingers(pointers: Map<number, [number, number]>): Gesture {
  const contacts = () => [...pointers.values()].map(([x, y]) => ({ x, y }));
  const start = measure(contacts())!;
  const state = { ...start, twist: 0, rolling: false };
  return {
    move() {
      const now = measure(contacts());
      if (!now) return;
      if (state.spread > 0 && now.spread > 0) api.zoomAt(now.spread / state.spread, now.x, now.y);
      const roll = rollFor(state, now, true);
      if (roll) api.rollAt(roll, now.x, now.y);
      api.O = [api.O[0] + now.x - state.x, api.O[1] + now.y - state.y];
      Object.assign(state, { x: now.x, y: now.y, spread: now.spread, angle: now.angle });
    },
    lift(left) {
      if (left.length > 1) return fingers(pointers);
      const [x, y] = pointers.get(left[0])!;
      return api.turn(left[0], x, y);
    },
  };
}
api.press.push((event, pointers) => (event.pointerType !== "mouse" && pointers.size > 1 ? fingers(pointers) : null));
