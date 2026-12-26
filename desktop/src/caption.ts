/**
 * The window's own buttons on Windows (`spec/desktop/app.md`): minimise, maximise or restore, and close, drawn at the
 * end of the tab strip as Windows 11 draws its caption buttons, since the window has no system frame.
 */
import { tauri } from "./bridge";

/** The three buttons' width in CSS px: 46 each, Windows' own. */
export const CAPTION_ROOM = 138;

const GLYPH = { minimise: "\uE921", maximise: "\uE922", restore: "\uE923", close: "\uE8BB" };

/** One caption button: its kind (a class), glyph in the system's icon font, spoken name and what a press does. */
function button(kind: string, glyph: string, label: string, act: () => Promise<void>): HTMLButtonElement {
  const node = document.createElement("button");
  node.type = "button";
  node.tabIndex = -1;
  node.className = `caption-button caption-${kind}`;
  node.textContent = glyph;
  node.setAttribute("aria-label", label);
  node.addEventListener("click", () => void act());
  return node;
}

/**
 * Stand the buttons in the window's corner and keep them in step with it: the maximise glyph with the window's size,
 * their ink with the strip's (`workspace` is the Workspace's element) and their strength with the window's focus.
 */
export function startCaption(workspace: HTMLElement): void {
  const own = tauri.window.getCurrentWindow();
  const bar = document.createElement("div");
  bar.id = "caption";
  const maximise = button("maximise", GLYPH.maximise, "Maximise", () => own.toggleMaximize());
  bar.append(button("minimise", GLYPH.minimise, "Minimise", () => own.minimize()), maximise, button("close", GLYPH.close, "Close", () => own.close()));
  document.body.append(bar);

  const size = async () => {
    const full = await own.isMaximized().catch(() => false);
    maximise.textContent = full ? GLYPH.restore : GLYPH.maximise;
    maximise.setAttribute("aria-label", full ? "Restore" : "Maximise");
  };
  void own.onResized(() => void size());
  void size();

  const focus = () => bar.toggleAttribute("data-inactive", !document.hasFocus());
  window.addEventListener("focus", focus);
  window.addEventListener("blur", focus);
  focus();

  const strip = workspace.shadowRoot;
  if (!strip) return;
  const tone = () => { document.documentElement.dataset.strip = strip.querySelector<HTMLElement>(".ws-layer")?.dataset.appearance ?? "light"; };
  new MutationObserver(tone).observe(strip, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-appearance"] });
  tone();
}
