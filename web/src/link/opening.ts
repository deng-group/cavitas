import { create } from "zustand";

/**
 * How the press to open a second window is going, for the button that took it.
 *
 * The press is not quick and it is not reliably successful. Where the kernel is
 * on the far end of an SSH connection the address it hands out is only reachable
 * if something forwarded the port, and whether anything did cannot be known
 * until a browser has either fetched the page or failed to: Python waits for
 * that, moves the scene to another port and tries once more, and only then
 * answers. Twenty seconds can pass. A button that looked unpressed for all of
 * it would be pressed again, and a button that reported success on the reply
 * alone would be lying, because the reply used to arrive before anyone had
 * looked.
 *
 * So the press has three readings and the button wears each of them. `opening`
 * is the wait, including the repair. `unreachable` is the outcome nothing on
 * this side can fix, and it carries what a person can do instead. `idle` is
 * both the start and a window that works -- a working window needs no state,
 * because it is on screen.
 *
 * This is transient and belongs to nobody but the button, which is why it is
 * here and not in the settings schema: there is nothing to remember about it
 * between sessions, and a remembered failure would outlive its cause.
 */
export type OpeningState = "idle" | "opening" | "unreachable";

interface Opening {
  state: OpeningState;
  /** What to do about an address that could not be reached. Empty otherwise. */
  advice: readonly string[];
  opening(): void;
  opened(): void;
  unreachable(advice: readonly string[]): void;
}

export const useOpening = create<Opening>((set) => ({
  state: "idle",
  advice: [],
  opening: () => set({ state: "opening", advice: [] }),
  opened: () => set({ state: "idle", advice: [] }),
  unreachable: (advice) => set({ state: "unreachable", advice }),
}));
