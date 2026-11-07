/** A full download belongs to the runtime, surviving panel moves but never a replaced scene. */
import { createStore } from "zustand/vanilla";
import { paneStore, onDispose } from "./runtime";
import { sceneFrames } from "./playback";
import { useScene } from "./store";
import type { DownloadProgress } from "./stream-download";
import { setPlayingOf } from "../sync/playhead";

interface DownloadState extends DownloadProgress {
  active: boolean;
  error: string;
  start(): void;
  cancel(): void;
}

export const useDownload = paneStore((runtime) => {
  let controller: AbortController | null = null;
  const store = createStore<DownloadState>((set, get) => ({
    active: false, error: "", done: 0, total: 0, viewDone: 0, viewTotal: 0,
    cancel() {
      controller?.abort();
      controller = null;
      set({ active: false, error: "" });
    },
    start() {
      if (get().active) return;
      const stream = sceneFrames(runtime)?.stream;
      if (!stream?.downloadAll) return;
      const own = new AbortController();
      controller = own;
      setPlayingOf(runtime, false);
      set({ active: true, error: "", done: 0, total: 0, viewDone: 0, viewTotal: 0 });
      let started = false;
      void stream.downloadAll(own.signal, (progress) => {
        if (controller !== own || own.signal.aborted || sceneFrames(runtime)?.stream !== stream) return;
        set(progress);
        if (!started && progress.viewDone === progress.viewTotal) {
          started = true;
          setPlayingOf(runtime, true);
        }
      }).then(() => {
        if (controller !== own || own.signal.aborted || sceneFrames(runtime)?.stream !== stream) return;
        controller = null;
        set({ active: false });
        if (!started) setPlayingOf(runtime, true);
      }, (error: unknown) => {
        if (controller !== own) return;
        own.abort();
        controller = null;
        set({ active: false, error: error instanceof Error ? error.message : String(error) });
      });
    },
  }));
  const unwatch = useScene.of(runtime).subscribe((state, before) => {
    if (state.document.frames !== before.document.frames) store.getState().cancel();
  });
  onDispose(runtime, () => { store.getState().cancel(); unwatch(); });
  return store;
});
