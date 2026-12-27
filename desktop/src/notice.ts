/** One pill of glass at the foot of the window, two seconds, monochrome (design.md, `Notices`); only the last shows. */
const box = document.querySelector<HTMLElement>("#problem")!;
const pill = document.querySelector<HTMLElement>("#notice")!;
let timer = 0;
export function notice(text: string, tone: "done" | "warning" = "done"): void {
  pill.textContent = text;
  pill.dataset.tone = tone;
  pill.hidden = false;
  box.hidden = true;
  window.clearTimeout(timer);
  timer = window.setTimeout(() => { pill.hidden = true; }, tone === "warning" ? 5000 : 2000);
}

/** The light or dark of the tab strip, which follows the scene showing, worn by what stands over it. */
const worn = [pill, box, document.querySelector<HTMLElement>("#issue")!];
export function followTone(root: ShadowRoot): void {
  const wear = () => {
    const strip = root.querySelector<HTMLElement>(".ws-layer");
    if (strip) for (const element of worn) for (const name of strip.style) element.style.setProperty(name, strip.style.getPropertyValue(name));
  };
  new MutationObserver(wear).observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-appearance"] });
  wear();
}

/** An error, in a box that stays until it is closed, with the way to report it (design.md, `Problem`). */
let problemSaid: string | null = null;
export const lastProblem = () => problemSaid;
export function problem(text: string): void {
  problemSaid = text;
  document.querySelector("#problem-text")!.textContent = text;
  pill.hidden = true;
  box.hidden = false;
}
export const hideProblem = () => { box.hidden = true; };
document.querySelector("#problem-close")!.addEventListener("click", hideProblem);
export function onReport(report: () => void): void {
  document.querySelector("#problem-report")!.addEventListener("click", report);
}

/** A non-modal card for text to read (the agent manual, the graphics report); Escape or its close button shuts it. */
const card = document.querySelector<HTMLDialogElement>("#sheet")!;
document.querySelector("#sheet-close")!.addEventListener("click", () => card.close());
card.addEventListener("keydown", (event) => { if (event.key === "Escape") card.close(); });
export function sheet(title: string, body: string): void {
  document.querySelector("#sheet-title")!.textContent = title;
  document.querySelector("#sheet-body")!.textContent = body;
  if (!card.open) card.show();
  card.focus();
}
