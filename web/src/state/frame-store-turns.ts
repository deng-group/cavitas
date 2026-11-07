/** When the frame store (`frame-store.ts`) reads, writes from memory, and hands a read piece on. */

/**
 * Reads go `READERS` at a time for the whole page, in the order the plans asked. A read its plan cancelled while it
 * waited its turn is skipped.
 */
const READERS = 4;
let readers = 0;
const waitingReads: (() => void)[] = [];

/** A turn to read, and how to give it back. */
export function readTurn(): Promise<() => void> {
  return new Promise((resolve) => {
    const start = () => {
      readers += 1;
      resolve(() => {
        readers -= 1;
        waitingReads.shift()?.();
      });
    };
    if (readers < READERS) start();
    else waitingReads.push(start);
  });
}

export const whenIdle = (work: () => void) =>
  typeof requestIdleCallback === "function" ? void requestIdleCallback(work, { timeout: 1000 }) : void setTimeout(work, 0);

const turns: (() => void)[] = [];
let channel: MessageChannel | null = null;

/**
 * A task of its own for each piece read from the store. Reads finish together, and decoded in one task they were
 * a hitch of a display frame or more; a task apiece lets the page draw between them.
 */
export function nextTask(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof MessageChannel === "undefined") return void setTimeout(resolve, 0);
    if (!channel) {
      channel = new MessageChannel();
      channel.port1.onmessage = () => turns.shift()?.();
      (channel.port1 as unknown as { unref?(): void }).unref?.();
    }
    turns.push(resolve);
    channel.port2.postMessage(null);
  });
}
