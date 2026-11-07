import { onlyRuntime, rootOf, type Runtime } from "../state/runtime";
import { subscribeViewerHandle, type ViewerHandle } from "../viewer/handle";
import { paneBootstrap } from "../shell/protocol";
import { useCamera } from "../state/camera";
import { useScene } from "../state/store";

/**
 * The still picture the notebook keeps once the panel is gone.
 *
 * A widget is a live view onto a running kernel and nothing else: close the
 * notebook and the output that is saved with it holds a reference to a model
 * that no longer exists, which is why a reopened notebook shows the widget's
 * bare repr where the viewer was. Presentation software has had the same
 * problem for as long as it has embedded other applications' documents, and
 * solves it the same way every time — an embedded object carries a rendered
 * picture of itself beside the live thing, and the picture is what is drawn
 * whenever the live thing cannot be.
 *
 * This is that picture. The panel captures the canvas as it stands and hands it
 * to whatever is holding the frame; the kernel side puts it in the widget's
 * output so it is saved with the notebook. See `cavitas/studio/transport.py`.
 *
 * Nothing here is on the drawing path. A capture is taken only once the scene
 * has been still for a moment, so a drag costs none, and it is scaled down
 * before it is sent because this is a thumbnail of a scene rather than the
 * figure the export tab produces.
 */

/** How long the scene has to stop changing before a capture is worth taking. */
const SETTLE = 1200;

/** The shortest gap between two captures, however much is going on. */
const GAP = 4000;

/** How wide the picture is kept. Wide enough to read, small enough to store. */
const WIDTH = 720;

/**
 * The scene as it stands, drawn once more and read back at thumbnail size.
 *
 * Read straight off the live canvas, at the resolution it is already drawn at:
 * a screenshot resizes the canvas to the screen's own density for the shot and
 * encodes the whole of it on the main thread, which is a hitch of a second or
 * more a moment after every drag on a large scene. Uncropped and uncaptioned,
 * because the picture stands in for the panel rather than for a figure. The
 * encoding is `toBlob`'s, which the browser does off the main thread.
 */
async function capture(handle: ViewerHandle): Promise<string | null> {
  // A viewer out of sight has given its context back and has nothing to read.
  if (handle.viewer.lost) return null;
  // A pane drawn by its page has no picture of its own canvas to copy: the
  // page draws it once more and hands it back.
  const drawnByPage = "sharedCanvas" in rootOf(handle.viewer.getCanvas()).dataset;
  const source: CanvasImageSource & { width: number; height: number } = drawnByPage
    ? await handle.viewer.picture()
    : handle.viewer.getCanvas();
  if (!source.width || !source.height) return null;
  const canvas = window.document.createElement("canvas");
  canvas.width = Math.min(WIDTH, source.width);
  canvas.height = Math.max(1, Math.round((source.height * canvas.width) / source.width));
  const painter = canvas.getContext("2d");
  if (!painter) return null;
  // The drawing buffer is not kept past the frame it is shown in, so the
  // scene is drawn and copied in one task.
  if (!drawnByPage) handle.viewer.draw();
  painter.drawImage(source, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
  if (!blob) return null;
  return new Promise((done) => {
    const reader = new FileReader();
    reader.onload = () => done(typeof reader.result === "string" ? reader.result : null);
    reader.onerror = () => done(null);
    reader.readAsDataURL(blob);
  });
}

/**
 * Start sending pictures of the scene to whatever is holding this frame.
 *
 * Safe to call at start-up whether or not anyone is listening: a page with no
 * parent — a served page, or a linked window — has nowhere to send one and does
 * not capture at all.
 */
export function installPreview(runtime: Runtime = onlyRuntime()): void {
  if (!window.parent || window.parent === window) return;
  // A split page hands on its first pane's picture only.
  const pane = paneBootstrap(runtime);
  if (pane && pane.index !== 0) return;

  let handle: ViewerHandle | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let last = 0;
  let sending = false;

  const send = async () => {
    if (!handle || sending) return;
    sending = true;
    last = Date.now();
    try {
      const preview = await capture(handle);
      if (preview) window.parent.postMessage({ cavitas: "preview", preview }, "*");
    } finally {
      sending = false;
    }
  };

  const schedule = () => {
    if (timer !== undefined) clearTimeout(timer);
    const wait = Math.max(SETTLE, last + GAP - Date.now());
    timer = setTimeout(() => void send(), wait);
  };

  subscribeViewerHandle((next) => {
    handle = next;
    if (next) schedule();
  }, runtime);
  useScene.of(runtime).subscribe(schedule);
  // The camera has a store of its own, and a view that was only turned is
  // exactly the change this picture exists to keep.
  useCamera.of(runtime).subscribe(schedule);
}
