import type { Object3D } from "three";
import { addGpu, currentPresent } from "../../lib/present-profile";

/**
 * The card's time for parts of a WebGL frame, where the browser offers `EXT_disjoint_timer_query_webgl2` and a probe
 * is asked for (`lib/present-profile.ts`). Only one such query may run at once, so a frame times its whole render,
 * the next only its coverage pass (each coverage mesh between its own begin and end), in turn; the decode of a
 * packed frame is timed where it runs, outside a render. A result is read some frames later, when the card has it,
 * and counted against the present it was made in.
 */
export interface GpuTimer {
  /** Time `work` as `pass`, unless a query is running. */
  time(pass: string, work: () => void): void;
  /** Time a render: the whole of it, or, every other frame, its coverage meshes alone (under `root`). */
  render(root: Object3D, work: () => void): void;
}

interface Ext {
  TIME_ELAPSED_EXT: number;
  GPU_DISJOINT_EXT: number;
}

export function gpuTimer(gl: WebGL2RenderingContext): GpuTimer | null {
  const ext = gl.getExtension("EXT_disjoint_timer_query_webgl2") as Ext | null;
  if (!ext) return null;
  const pending: { query: WebGLQuery; pass: string; present: number }[] = [];
  const spare: WebGLQuery[] = [];
  let running = false;
  let frames = 0;
  const poll = () => {
    const disjoint = gl.getParameter(ext.GPU_DISJOINT_EXT) as boolean;
    while (pending.length && gl.getQueryParameter(pending[0].query, gl.QUERY_RESULT_AVAILABLE)) {
      const { query, pass, present } = pending.shift()!;
      if (!disjoint) addGpu(pass, (gl.getQueryParameter(query, gl.QUERY_RESULT) as number) / 1e6, present);
      spare.push(query);
    }
  };
  const begin = (pass: string): boolean => {
    if (running || pending.length > 64) return false;
    const query = spare.pop() ?? gl.createQuery();
    if (!query) return false;
    gl.beginQuery(ext.TIME_ELAPSED_EXT, query);
    pending.push({ query, pass, present: currentPresent() });
    running = true;
    return true;
  };
  const end = () => {
    if (!running) return;
    gl.endQuery(ext.TIME_ELAPSED_EXT);
    running = false;
  };
  const time = (pass: string, work: () => void) => {
    poll();
    const began = begin(pass);
    try {
      work();
    } finally {
      if (began) end();
    }
  };
  return {
    time,
    render(root, work) {
      frames += 1;
      if (frames % 2) return time("render", work);
      poll();
      // Each coverage mesh's own hooks run as ever, the query begun after its own before-hook and ended after it draws.
      const hooked: { object: Object3D; before: Object3D["onBeforeRender"]; after: Object3D["onAfterRender"] }[] = [];
      root.traverse((object) => {
        if (!object.userData.coverage || !object.visible) return;
        const before = object.onBeforeRender;
        const after = object.onAfterRender;
        hooked.push({ object, before, after });
        object.onBeforeRender = function (...args) {
          before.apply(this, args);
          begin("coverage");
        };
        object.onAfterRender = function (...args) {
          end();
          after.apply(this, args);
        };
      });
      try {
        work();
      } finally {
        end();
        for (const { object, before, after } of hooked) {
          object.onBeforeRender = before;
          object.onAfterRender = after;
        }
      }
    },
  };
}
