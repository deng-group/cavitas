// Constructed stylesheets share the compiled reset/rules across repeated mounts.
const sheets = new WeakMap<Document, CSSStyleSheet>();
/**
 * Register the stylesheet's `@property` rules on the document itself. A shadow root ignores `@property`, and
 * Tailwind's shadow, ring, transform and gradient utilities read custom properties those rules give initial values:
 * inside the viewer's shadow root every `shadow-*` came out as no shadow (a switch's knob lost its edge against its
 * track, user 2026-11-05: "all switch are fucked"). Registered on the document, they hold in every shadow root of it.
 * Done once per document; the rules are global and harmless to the page around.
 */
export function registerProperties(doc: Document, css: string): void {
  if (doc.head?.querySelector("style[data-cavitas-properties]")) return;
  const rules = css.match(/@property\s+--[\w-]+\s*\{[^}]*\}/g);
  if (!rules?.length || !doc.head) return;
  const style = doc.createElement("style");
  style.dataset.cavitasProperties = "";
  style.textContent = rules.join("\n");
  doc.head.append(style);
}

/** The host's font (`--cavitas-font`), where it names one, over the stylesheet's; it stands after the rules a viewer's own style sets on `:host`. */
export const HOST_FONT = "\n:host{--font-host:var(--cavitas-font,var(--font-sans));font-family:var(--font-host)} :is([data-cavitas-root],.ws){--font-sans:var(--font-host)}";

export function applyShadowStyles(root: ShadowRoot, css: string): () => void {
  const doc = root.ownerDocument;
  registerProperties(doc, css);
  const Sheet = (doc.defaultView as (Window & typeof globalThis) | null)?.CSSStyleSheet;
  if (Sheet?.prototype.replaceSync && "adoptedStyleSheets" in root) {
    let sheet = sheets.get(doc);
    if (!sheet) {
      sheet = new Sheet(); sheet.replaceSync(css); sheets.set(doc, sheet);
    }
    const shared = sheet;
    root.adoptedStyleSheets = [...root.adoptedStyleSheets, shared];
    return () => { root.adoptedStyleSheets = root.adoptedStyleSheets.filter((item) => item !== shared); };
  }
  const style = doc.createElement("style");
  style.textContent = css; root.append(style);
  return () => style.remove();
}
