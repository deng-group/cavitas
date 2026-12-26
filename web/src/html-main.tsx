import { htmlBoot } from "./state/html-boot";
// The renderer travels inside the page, which is the whole of the package's
// promise: a notebook cell has no server to fetch from, a saved notebook is
// only as durable as the URLs in it, and a laptop on a plane draws nothing if
// a script tag has to be resolved first. This used to be a `<script src>` on
// `cdn.jsdelivr.net` in `index.html`, so every viewer opening was a request to
// a third party and an offline one was a blank canvas. It is now `three`,
// imported by `viewer/gl/` and tree-shaken to the parts this viewer draws
// with, which `vite-plugin-singlefile` inlines like everything else.
// First, so every module after it finds the scene where a page that assigns it would have put it.
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { automationFor, installAutomation } from "./lib/automation";
import { installAgent } from "./lib/agent";
import { installBridge } from "./lib/bridge";
import { installPreview } from "./lib/preview";
import { startPageFeatures } from "./feature/page-features";
import { startFeatures } from "./feature/registry";
import { installMemory } from "./state/persistence";
import { watchScene } from "./state/playback";
import { watchFramePoses } from "./state/frame-poses";
import { installLinkSync } from "./link/sync";
import { Shell } from "./shell/Shell";
import { madePaneScenes } from "./shell/PaneRoot";
import { installPane } from "./shell/pane";
import { installLinkGroup } from "./link/group-member";
import { watchCover } from "./viewer/cover";
import { installWindowLink } from "./shell/window-link";
import { isShell, paneBootstrap } from "./shell/protocol";
import { startWhenSeen, startNow } from "./lib/wake";
import { startConversation, startupTimeline } from "./shell/conversation";
import { mark } from "./lib/timeline";
import { RuntimeContext, windowRuntime } from "./state/runtime";
import { hasPieces, loadPieces } from "./document/pieces";
import { watchLazyPolyhedra } from "./state/lazy-polyhedra";
import { LoadingScreen } from "./ui/LoadingScreen";
import { setLoading } from "./state/loading";
import { measureDevice, measureWhileLoading, wantsDeviceTest } from "./viewer/points/device-run";

mark("bundle");

/** The scene this document opened with: a lone viewer's, or the split page's own playhead. */
const runtime = windowRuntime();

const root = document.getElementById("cavitas-root");
// A split page is a shell of frames, each of which is this application with
// one scene; see `shell/Shell.tsx`. The shell draws no scene, so none of what
// follows is about anything it holds.
const split = isShell(runtime);
// Before the shell is drawn, so a split page's window opens on the arrangement
// it was sent rather than on Python's and then moves.
if (split) {
  startConversation();
  installWindowLink();
  // The page draws no scene of its own: it answers for its startup, and each
  // pane made so far answers as a lone viewer's handle does, at its index.
  (window as unknown as { cavitas: unknown }).cavitas = {
    timeline: startupTimeline,
    start: startNow,
    get panes() {
      startNow();
      return madePaneScenes().map((scene) => (scene ? automationFor(scene) : null));
    },
  };
}
const reactRoot = root ? createRoot(root) : null;
const draw = () => {
  if (reactRoot) {
    reactRoot.render(
      <StrictMode>
        <RuntimeContext.Provider value={runtime}>{split ? <Shell /> : <App />}</RuntimeContext.Provider>
      </StrictMode>,
    );
  }
};
function boot(): void {
  // A pane is started by its page, which was itself seen first.
  if (paneBootstrap(runtime)) draw();
  else startWhenSeen(draw);

  if (!split) {
    // All started outside React because none of them is about anything React
    // draws: the panel reports where it stands, remembers where it stands, and
    // has its picture taken, whether or not anyone is looking at it.
    (window as unknown as { cavitas: unknown }).cavitas = installAutomation(runtime);
    installBridge(runtime);
    installAgent(runtime);
    installPreview(runtime);
    installMemory(runtime);
    installLinkSync(runtime);
    // A selection's members can be trajectories, so the frames follow the scene.
    watchScene(runtime);
    // After it, so a swapped scene has dropped its old frames before this writes
    // the new scene's guests into them.
    watchFramePoses(runtime);
    // Polyhedra Python deferred are asked for over the route the scene's pages came by, when first shown.
    watchLazyPolyhedra(runtime, servedPieces);
    // Last, so a pane of a split page starts from a viewer that is complete.
    installPane(runtime);
    installLinkGroup(runtime);
    startFeatures(runtime);
    if (!paneBootstrap(runtime)) watchCover(runtime);
  }
  if (!paneBootstrap(runtime)) startPageFeatures(runtime, split);
}

// A large scene's columns come beside the page (`document/pieces.ts`): nothing reads the scene until they are in, and
// the first time the points path draws on a device, the device is measured (`viewer/points/device-run.ts`). The page
// says which while it waits (`spec/panel/loading.md`).
const served = htmlBoot<Record<string, unknown>>("__CAVITAS_SCENE__");
const sites = (served?.sites as { count?: number } | undefined)?.count ?? 0;
const servedPieces = hasPieces(served) ? { token: served.pieces.token, urls: served.pieces.urls } : undefined;
async function prepare(): Promise<void> {
  const loading = !split && (hasPieces(served) || sites > 0);
  if (loading) reactRoot?.render(<LoadingScreen />);
  if (!split && hasPieces(served)) {
    const total = served.pieces.bytes;
    setLoading({ said: "Receiving the scene", done: 0, total, unit: "MB" });
    try {
      await loadPieces(served, runtime, undefined, (done) => setLoading({ said: "Receiving the scene", done, total, unit: "MB" }));
    } catch (error) {
      console.error(error);
      setLoading({ said: "The scene did not arrive", failed: `${(error as Error).message}. Show the scene again from Python to reload it.` });
      return;
    }
  }
  if (!split && (await wantsDeviceTest(sites))) await measureWhileLoading(runtime);
  if (loading) setLoading({ said: "Building the scene" });
  boot();
}
/** The page `cavitas device test` opens: the device test alone, its progress, and where the profile was kept. */
async function testOnly(): Promise<void> {
  reactRoot?.render(<LoadingScreen />);
  const said = "Measuring this device";
  try {
    const { profile, sent } = await measureDevice(runtime, ({ step, steps }) => setLoading({ said, done: step, total: steps, unit: "step" }));
    setLoading({ said: `Measured ${profile.device}${sent.ok ? `; kept in ${sent.path}` : ""}`, finished: true,
      ...(sent.ok ? {} : { failed: `Not kept by Python: ${sent.error}` }) });
  } catch (error) {
    setLoading({ said: "This device could not be measured", failed: (error as Error).message });
  }
}
if (htmlBoot("__CAVITAS_DEVICE_TEST__") === true) void testOnly();
else void prepare();

