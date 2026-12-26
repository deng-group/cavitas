import { useEffect, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { App } from "../App";
import { closeRoot } from "../lib/close-root";
import { installBridge } from "../lib/bridge";
import { installPreview } from "../lib/preview";
import { yieldPage } from "../lib/yield-page";
import { installLinkSync } from "../link/sync";
import { watchFramePoses } from "../state/frame-poses";
import { watchLazyPolyhedra } from "../state/lazy-polyhedra";
import { installMemory } from "../state/persistence";
import { watchScene } from "../state/playback";
import { holdRoot, libraryRuntime, onDispose, RuntimeContext, windowRuntime, type Runtime } from "../state/runtime";
import { drawInto } from "../viewer/gl/shared";
import { startFeatures } from "../feature/registry";
import { installPane } from "./pane";
import { panesPage } from "./protocol";
import { pageCanvas } from "./PaneRoot";
import { useShell } from "./store";
import { releaseOpeningFill } from "../state/opening-fill";
import { currentViewerHandle } from "../viewer/handle";

const started = new WeakSet<Runtime>();

/** A scene has its own cancellable mount job and React root, beside the shell's cheap layout and tab state. */
export function PaneScene({ scene, host }: { scene: Runtime; host: HTMLDivElement }) {
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const job = new AbortController();
    let root: Root | undefined;
    void (async () => {
      await yieldPage(job.signal);
      const canvas = pageCanvas();
      if (!canvas || !container.current) return;
      if (!started.has(scene)) {
        started.add(scene);
        holdRoot(scene, host);
        drawInto(scene, canvas);
        if (!libraryRuntime(scene)) {
          installBridge(scene); installPreview(scene); installMemory(scene); installLinkSync(scene);
        }
        onDispose(scene, watchScene(scene)); onDispose(scene, watchFramePoses(scene));
        onDispose(scene, watchLazyPolyhedra(scene)); installPane(scene);
        // The Workspace starts them itself, in the tabs a person opens and not in the one that warms the viewer up.
        if (!panesPage(windowRuntime())?.workspace) startFeatures(scene);
        const index = (scene.boot.__CAVITAS_PANE__ as { index: number }).index;
        let stop = () => {};
        const ready = () => {
          if (!useShell.getState().panes[index]?.ready) return;
          const viewer = currentViewerHandle(scene)?.viewer;
          if (!viewer) return;
          stop();
          void viewer.compiled().then(() => releaseOpeningFill(scene)).catch(() => {});
        };
        stop = useShell.subscribe(ready);
        onDispose(scene, stop);
        ready();
      }
      await yieldPage(job.signal);
      root = createRoot(container.current!);
      root.render(<RuntimeContext.Provider value={scene}><App /></RuntimeContext.Provider>);
    })().catch(error => { if (!job.signal.aborted) console.error("cavitas: pane mounting failed", error); });
    return () => {
      job.abort(new DOMException("The tab was closed", "AbortError"));
      // The shell can be committing its own close. Finish that commit before unmounting this independent root.
      if (root) queueMicrotask(() => closeRoot(root!));
    };
  }, [scene, host]);
  return <div ref={container} style={{ position: "absolute", inset: 0 }} />;
}
