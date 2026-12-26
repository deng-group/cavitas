/**
 * One copy of a group's rows: the card's, once they are on it (`gl/renderer.ts`). A row texture lets its data go
 * as it is uploaded, and the rows of a mesh a frame did not draw are uploaded after the picture, one a task, so they
 * go too. A mesh every row of which is too small to draw (the whole structure at a million sites in a small canvas)
 * was never drawn, and its rows stayed on the page.
 */
import type { DataTexture, Mesh, Object3D, ShaderMaterial, Texture } from "three";
import { dropRows } from "./instances";

const letGoOnceUploaded = (texture: Texture): void => dropRows(texture as DataTexture);

const rowsHeld = (texture: Texture): boolean => ((texture.image as { data?: ArrayLike<number> }).data?.length ?? 0) > 0;

/** Every batch's row texture under `subject` still holding its data, each told to let it go once uploaded. */
export function rowsOnThePage(subject: Object3D): Texture[] {
  const held: Texture[] = [];
  subject.traverse((object) => {
    if (!object.userData.batch && !object.userData.batchOfTwin) return;
    const rows = ((object as Mesh).material as ShaderMaterial).uniforms?.instanceRows?.value as Texture | null;
    if (!rows) return;
    if (!rows.onUpdate) rows.onUpdate = letGoOnceUploaded;
    if (rowsHeld(rows) && !held.includes(rows)) held.push(rows);
  });
  return held;
}

/** Upload, a task at a time, whichever of the textures it is handed still hold their rows; `upload` is the context's. */
export function rowSender(upload: (texture: Texture) => void): (textures: readonly Texture[]) => void {
  const waiting: Texture[] = [];
  const next = (): void => {
    const rows = waiting.shift();
    if (rows && rowsHeld(rows)) upload(rows);
    if (waiting.length) setTimeout(next, 0);
  };
  return (textures) => {
    const idle = !waiting.length;
    for (const rows of textures) if (!waiting.includes(rows)) waiting.push(rows);
    if (idle && waiting.length) setTimeout(next, 0);
  };
}
