/** The key of the layers' colours over the live canvas: a small canvas of its own, inked only when what it says changes and moved only when its place does. */
import type { LayerSet } from "../engine/layers/set";
import type { Settings } from "../types";
import { keyEntries, layerLegend } from "./layer-decoration";
import type { Block } from "./legend/blocks";

/** CSS pixels round the key, for a glyph that reaches past its measured box. */
const ROOM = 4;
/** Milliseconds a place is kept for: looking for what stands there costs more than anything else here. */
const PLACE_KEPT = 500;

export class LiveKey {
  private canvas: HTMLCanvasElement | null = null;
  private block: Block | null = null;
  private said = "";
  private placedUntil = 0;
  private due: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly host: HTMLElement) {}

  draw(layers: LayerSet, time: number, settings: Settings): void {
    const entries = keyEntries(layers, time), pixels = window.devicePixelRatio || 1;
    const said = entries.length ? JSON.stringify([entries, settings.background, pixels, document.fonts?.status]) : "";
    if (said !== this.said) {
      this.said = said;
      this.block = layerLegend(entries, settings);
      this.ink(pixels);
      this.placedUntil = 0;
    }
    const now = performance.now();
    if (!this.block) return;
    if (now < this.placedUntil) {
      // Looked for once more when the time is up: no draw may follow this one.
      this.due ??= setTimeout(() => { this.due = undefined; if (this.block) this.place(this.block); }, this.placedUntil - now);
      return;
    }
    this.placedUntil = now + PLACE_KEPT;
    this.place(this.block);
  }

  private ink(pixels: number): void {
    if (!this.block) {
      this.canvas?.remove();
      this.canvas = null;
      return;
    }
    if (!this.canvas) {
      this.canvas = document.createElement("canvas");
      this.canvas.dataset.cavitasKey = "";
      this.canvas.setAttribute("aria-hidden", "true");
      this.host.appendChild(this.canvas);
    }
    const width = Math.ceil(this.block.width) + 2 * ROOM, height = Math.ceil(this.block.height) + 2 * ROOM;
    this.canvas.style.cssText = `position:absolute;width:${width}px;height:${height}px;pointer-events:none;`;
    this.canvas.width = Math.round(width * pixels);
    this.canvas.height = Math.round(height * pixels);
    this.block.draw(this.canvas.getContext("2d")!, ROOM * pixels, ROOM * pixels, pixels);
  }

  /** At the bottom left, past the frame rail and the axes where they stand there. */
  private place({ width, height }: Block): void {
    const box = this.host.getBoundingClientRect(), top = box.bottom - height - 12;
    let left = box.left + 12;
    const standing = [...(this.host.getRootNode() as ParentNode).querySelectorAll(".frame-rail, .scene-gizmo")].map((each) => each.getBoundingClientRect());
    for (const each of standing.sort((one, other) => one.left - other.left)) {
      if (each.right > left && each.left < left + width && each.bottom > top && each.top < box.bottom) left = each.right + 12;
    }
    this.canvas!.style.left = `${left - box.left - ROOM}px`;
    this.canvas!.style.bottom = `${12 - ROOM}px`;
  }
}
