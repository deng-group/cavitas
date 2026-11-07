const jobs: (() => void)[] = [];
let channel: MessageChannel | undefined;
/** Give input and rendering a turn, including in an occluded WebKit window whose timers are throttled. */
export function yieldPage(signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    if (!channel) {
      channel = new MessageChannel();
      channel.port1.onmessage = () => jobs.shift()?.();
    }
    const stop = () => { signal?.removeEventListener("abort", abort); };
    const abort = () => { stop(); reject(signal?.reason); };
    signal?.addEventListener("abort", abort, { once: true });
    jobs.push(() => { stop(); if (!signal?.aborted) resolve(); });
    channel.port2.postMessage(0);
  });
}
