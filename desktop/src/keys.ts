/**
 * The keys the menu bar answers on a Mac, where the window has no menu bar (`spec/desktop/app.md`). The rest (new tab,
 * open, close, reopen, the tabs) are the Workspace's own; these are heard before them, so ⇧ is not passed over.
 */
const KEYS: [test: (event: KeyboardEvent) => boolean, action: string][] = [
  [(event) => event.shiftKey && !event.altKey && event.code === "KeyS", "save-image"],
  [(event) => event.shiftKey && !event.altKey && event.code === "Backslash", "split-down"],
  [(event) => event.altKey && !event.shiftKey && event.code === "KeyP", "toggle-panel"],
];

/** Call `act` with the menu item's id for each of its keys; to be started before the Workspace, which hears keys too. */
export function startKeys(act: (id: string) => void): void {
  window.addEventListener("keydown", (event) => {
    if (!event.ctrlKey || event.metaKey) return;
    const action = KEYS.find(([test]) => test(event))?.[1];
    if (!action) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!event.repeat) act(action);
  }, true);
}
