import { useLayoutEffect, useState, type RefObject } from "react";
import { blockedCells, gridFor, type Grid, type Rect } from "./widget-grid";

/** What a widget may not cover: the scene's own controls (the corner rows, the playhead, the axes, the caption) and the open panel and list. */
const CHROME = [".strip-controls", ".frame-rail", ".scene-gizmo", ".panel-toggle", ".corner-extras-float", ".scene-title",
  ".panel-frame-open .panel-pane", ".strip-frame-open .strip-pane"];

export interface SceneGrid {
  grid: Grid;
  blocked: Set<string>;
  width: number;
  height: number;
  /** The scene's top-left on the page, for reading a pointer onto the grid. */
  left: number;
  top: number;
}

/**
 * The grid of the scene `anchor` stands in (its parent element), measured again whenever the scene or any of its own
 * controls changes size, and whenever `surfaces` (which of the panel and the list are open) changes; their cells are
 * blocked.
 */
export function useSceneGrid(anchor: RefObject<HTMLElement | null>, active: boolean, surfaces: string): SceneGrid | null {
  const [measured, setMeasured] = useState<SceneGrid | null>(null);
  useLayoutEffect(() => {
    const ground = anchor.current?.parentElement;
    if (!ground || !active) return;
    const measure = () => {
      const box = ground.getBoundingClientRect();
      const inset = (parseFloat(getComputedStyle(ground).getPropertyValue("--panel-inset")) || 0) + 8;
      const grid = gridFor(box.width, box.height, inset);
      const rects: Rect[] = [];
      for (const element of ground.querySelectorAll<HTMLElement>(CHROME.join(","))) {
        const look = getComputedStyle(element);
        if (look.visibility === "hidden" || look.display === "none" || Number(look.opacity) === 0) continue;
        const rect = element.getBoundingClientRect();
        if (!rect.width || !rect.height) continue;
        rects.push({ left: rect.left - box.left, top: rect.top - box.top, right: rect.right - box.left, bottom: rect.bottom - box.top });
      }
      setMeasured({ grid, blocked: blockedCells(grid, rects), width: box.width, height: box.height, left: box.left, top: box.top });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(ground);
    for (const element of ground.querySelectorAll<HTMLElement>(CHROME.join(","))) observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, [anchor, active, surfaces]);
  return active ? measured : null;
}
