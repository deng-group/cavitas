/** One pill of glass at the foot of the window, two seconds, monochrome (design.md, `Notices`); only the last shows. */
const pill = document.querySelector<HTMLElement>("#notice")!;
let timer = 0;
export function notice(text: string, tone: "done" | "warning" = "done"): void {
  pill.textContent = text;
  pill.dataset.tone = tone;
  pill.hidden = false;
  window.clearTimeout(timer);
  timer = window.setTimeout(() => { pill.hidden = true; }, tone === "warning" ? 5000 : 2000);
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
