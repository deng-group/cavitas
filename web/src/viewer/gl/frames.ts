import { WebGLRenderer } from "three";

/**
 * One WebGL context for every viewer in a same-origin frame of one page.
 *
 * A browser keeps sixteen live contexts per renderer process and takes the oldest away for the seventeenth, and
 * same-origin frames share their host's process and main thread. A board of sixty exported views, each in its own
 * frame, would hold sixty contexts and leave forty-four of them blank for good. Here the top document holds one canvas
 * and one context; each frame keeps its own three.js `WebGLRenderer`, bound to that context, draws its scene into the
 * corner of the shared canvas and copies the picture into its own visible canvas in the same task.
 *
 * `renderer.resetState()` runs whenever the context was last used by another frame, because every renderer caches the
 * GL state it believes is set. The context handed to three is a wrapper that notices the change of hands and tracks
 * every GL object the frame creates, so a frame that unloads gives all of them back. The state lives in a plain data
 * object on `window.top`, never in a frame's closures, so it outlives the frame that made it.
 *
 * A frame of another origin and a page opened on its own get no shared context and keep their own.
 */

const KEY = "__cavitasFrameContext";
const VERSION = 1;
const GRANULE = 64;
const RESTORE_AFTER = 250;

const DELETES: Record<string, string> = {
  createBuffer: "deleteBuffer",
  createTexture: "deleteTexture",
  createProgram: "deleteProgram",
  createShader: "deleteShader",
  createFramebuffer: "deleteFramebuffer",
  createRenderbuffer: "deleteRenderbuffer",
  createVertexArray: "deleteVertexArray",
  createQuery: "deleteQuery",
  createSampler: "deleteSampler",
  createTransformFeedback: "deleteTransformFeedback",
};

/** Calls that read nothing a frame's state could have changed. */
const STATELESS = new Set([
  "getExtension",
  "getSupportedExtensions",
  "getContextAttributes",
  "getShaderPrecisionFormat",
  "getProgramParameter",
  "getProgramInfoLog",
  "getShaderParameter",
  "getShaderInfoLog",
  "getUniformLocation",
  "getAttribLocation",
  "getActiveUniform",
  "getActiveAttrib",
  "getUniformBlockIndex",
  "isContextLost",
  "getError",
]);

interface Member {
  window: Window;
  local: HTMLCanvasElement;
  renderer: WebGLRenderer | null;
}

interface Shared {
  version: number;
  canvas: HTMLCanvasElement;
  gl: WebGL2RenderingContext | null;
  loseContext: { restoreContext(): void } | null;
  /** The member whose renderer's cached GL state matches the context. */
  owner: Member | null;
  restoring: boolean;
  members: Set<Member>;
  due: Map<Member, (now: number) => void>;
  asked: number;
  driver: Member | null;
}

export interface Borrowed {
  readonly renderer: WebGLRenderer;
  /** Draw `draw` in the page's next animation frame, with every other frame's due draws; returns the way to take it back. */
  schedule(draw: (now: number) => void): () => void;
  /** The pixels of the shared buffer drawn at (`x`, GL's row `y` from the bottom), `width` by `height`, copied into the frame's own canvas. */
  copyOut(x: number, y: number, width: number, height: number): void;
  /** A rectangle of the frame's own canvas, in the same GL terms, made clear. */
  clearOut(x: number, y: number, width: number, height: number): void;
  /** Give back everything this frame made in the shared context. */
  dispose(): void;
}

function sharedOf(top: Window): Shared | null {
  const holder = top as unknown as Record<string, Shared | undefined>;
  let shared = holder[KEY];
  if (!shared) {
    const canvas = top.document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const options = { antialias: true, alpha: true, stencil: true, depth: true, preserveDrawingBuffer: false };
    const gl = canvas.getContext("webgl2", options) as WebGL2RenderingContext | null;
    shared = {
      version: VERSION,
      canvas,
      gl,
      loseContext: gl?.getExtension("WEBGL_lose_context") ?? null,
      owner: null,
      restoring: false,
      members: new Set(),
      due: new Map(),
      asked: 0,
      driver: null,
    };
    holder[KEY] = shared;
  }
  if (shared.version !== VERSION || !shared.gl) return null;
  return shared;
}

function topWindow(): Window | null {
  try {
    const top = window.top;
    if (!top || top === window) return null;
    void top.document;
    return top;
  } catch {
    return null;
  }
}

/** Whether this page is a frame of a page of its own origin, whose one context every such frame shares. */
export const inSameOriginFrame = (): boolean => topWindow() !== null;

/**
 * The shared context's drawing buffer grows to the largest frame, and shrinks back once it holds more than twice the
 * pixels the largest frame now needs: a board zoomed in asks its frames for a denser canvas, and zoomed out again it
 * asks for the old one, which would otherwise leave the multisampled buffer of the densest moment held for good.
 */
function grow(shared: Shared, local: HTMLCanvasElement): void {
  let needWidth = local.width;
  let needHeight = local.height;
  for (const member of shared.members) {
    needWidth = Math.max(needWidth, member.local.width);
    needHeight = Math.max(needHeight, member.local.height);
  }
  needWidth = Math.max(GRANULE, Math.ceil(needWidth / GRANULE) * GRANULE);
  needHeight = Math.max(GRANULE, Math.ceil(needHeight / GRANULE) * GRANULE);
  if (shared.canvas.width * shared.canvas.height > 2 * needWidth * needHeight) {
    shared.canvas.width = needWidth;
    shared.canvas.height = needHeight;
    shared.owner = null;
    return;
  }
  const width = Math.ceil(local.width / GRANULE) * GRANULE;
  const height = Math.ceil(local.height / GRANULE) * GRANULE;
  if (shared.canvas.width >= width && shared.canvas.height >= height) return;
  shared.canvas.width = Math.max(shared.canvas.width, width);
  shared.canvas.height = Math.max(shared.canvas.height, height);
  shared.owner = null;
}

function drawDue(shared: Shared): void {
  shared.asked = 0;
  const draws = [...shared.due];
  shared.due.clear();
  for (const [member, draw] of draws) {
    try {
      draw(member.window.performance.now());
    } catch (error) {
      member.window.setTimeout(() => {
        throw error;
      });
    }
  }
}

function ask(shared: Shared, top: Window): void {
  if (shared.asked || !shared.due.size) return;
  shared.driver = shared.due.keys().next().value ?? null;
  shared.asked = top.requestAnimationFrame(() => drawDue(shared));
}

/** Make the context `member`'s: its renderer forgets the GL state it cached if another frame has used the context since. */
function claim(shared: Shared, member: Member): void {
  if (shared.owner === member) return;
  shared.owner = member;
  member.renderer?.resetState();
}

/** A WebGL context whose every call first makes sure the frame's renderer owns the shared state. */
function wrapped(shared: Shared, member: Member, tracked: Map<object, string>): WebGL2RenderingContext {
  const gl = shared.gl!;
  const wrapper: Record<string, unknown> = {};
  const accessors: PropertyDescriptorMap = {
    canvas: { get: () => member.local },
    drawingBufferWidth: {
      get: () => {
        grow(shared, member.local);
        return Math.min(gl.drawingBufferWidth, member.local.width);
      },
    },
    drawingBufferHeight: {
      get: () => {
        grow(shared, member.local);
        return Math.min(gl.drawingBufferHeight, member.local.height);
      },
    },
  };
  for (const key in gl) {
    if (key in accessors) continue;
    const value = (gl as unknown as Record<string, unknown>)[key];
    if (typeof value === "function") {
      const remove = DELETES[key];
      const call = value as (...args: unknown[]) => unknown;
      wrapper[key] = (...args: unknown[]) => {
        if (!STATELESS.has(key)) claim(shared, member);
        const result = call.apply(gl, args);
        if (remove && result) tracked.set(result as object, remove);
        else if (key.startsWith("delete") && args[0]) tracked.delete(args[0] as object);
        return result;
      };
    } else if (typeof value === "number") {
      wrapper[key] = value;
    } else {
      accessors[key] = {
        get: () => (gl as unknown as Record<string, unknown>)[key],
        set: (next) => {
          (gl as unknown as Record<string, unknown>)[key] = next;
        },
      };
    }
  }
  Object.defineProperties(wrapper, accessors);
  return wrapper as unknown as WebGL2RenderingContext;
}

/**
 * Bind a renderer to the page-wide context, or null where the page does not offer one: a page opened on its own, a
 * frame of another origin.
 */
export function borrowContext(): Borrowed | null {
  const top = topWindow();
  if (!top) return null;
  const shared = sharedOf(top);
  if (!shared) return null;
  const local = window.document.createElement("canvas");
  const member: Member = { window, local, renderer: null };
  const tracked = new Map<object, string>();
  const context = wrapped(shared, member, tracked);
  shared.members.add(member);
  const renderer = new WebGLRenderer({ canvas: local, context: context as unknown as WebGL2RenderingContext });
  member.renderer = renderer;
  shared.owner = null;

  const render = renderer.render.bind(renderer);
  renderer.render = (scene, camera) => {
    grow(shared, local);
    render(scene, camera);
  };
  // Claimed first: three notes the target and only then calls GL, whose claim would make it forget the target it had
  // just noted, and the picture meant for it was drawn on the canvas.
  const setRenderTarget = renderer.setRenderTarget.bind(renderer);
  renderer.setRenderTarget = (...target) => {
    claim(shared, member);
    setRenderTarget(...target);
  };
  const painter = (): CanvasRenderingContext2D => local.getContext("2d")!;

  const forwards: [string, (event: Event) => void][] = [];
  for (const type of ["webglcontextlost", "webglcontextrestored"]) {
    const forward = (event: Event): void => {
      if (type === "webglcontextrestored") {
        shared.restoring = false;
        tracked.clear();
        shared.owner = null;
      } else {
        event.preventDefault();
        window.setTimeout(() => {
          if (shared.restoring || !shared.gl!.isContextLost()) return;
          shared.restoring = true;
          shared.loseContext?.restoreContext();
        }, RESTORE_AFTER);
      }
      local.dispatchEvent(new Event(type, { cancelable: true }));
    };
    shared.canvas.addEventListener(type, forward);
    forwards.push([type, forward]);
  }

  let gone = false;
  const dispose = (): void => {
    if (gone) return;
    gone = true;
    window.removeEventListener("pagehide", dispose);
    for (const [type, forward] of forwards) shared.canvas.removeEventListener(type, forward);
    shared.due.delete(member);
    if (shared.driver === member) {
      top.cancelAnimationFrame(shared.asked);
      shared.asked = 0;
      shared.driver = null;
    }
    shared.members.delete(member);
    shared.owner = member;
    renderer.dispose();
    const gl = shared.gl!;
    for (const [object, remove] of tracked) (gl as unknown as Record<string, (object: object) => void>)[remove](object);
    tracked.clear();
    shared.owner = null;
    if (!shared.members.size) {
      shared.canvas.width = 1;
      shared.canvas.height = 1;
    } else ask(shared, top);
  };
  window.addEventListener("pagehide", dispose);

  return {
    renderer,
    schedule(draw) {
      shared.due.set(member, draw);
      ask(shared, top);
      return () => {
        shared.due.delete(member);
      };
    },
    copyOut(x, y, width, height) {
      const at = local.height - y - height;
      painter().clearRect(x, at, width, height);
      painter().drawImage(shared.canvas, x, shared.canvas.height - y - height, width, height, x, at, width, height);
    },
    clearOut(x, y, width, height) {
      painter().clearRect(x, local.height - y - height, width, height);
    },
    dispose,
  };
}
