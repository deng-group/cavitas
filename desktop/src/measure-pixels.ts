/** A same-view comparison: a coverage dip alone says nothing about a crystal's completeness. */
type Rect = { left: number; top: number; width: number; height: number };
type Area = { x: number; y: number; width: number; height: number };
export function pixelDifference(a: Uint8Array, b: Uint8Array, bufferWidth: number, bufferHeight: number, area: Area) {
  if (a.length !== bufferWidth * bufferHeight * 4 || b.length !== a.length)
    throw new Error('pixel comparison needs complete RGBA buffers of the same size');
  let changed = 0, maxDelta = 0;
  for (let y = area.y; y < area.y + area.height; y++) for (let x = area.x; x < area.x + area.width; x++) {
    const at = ((bufferHeight - 1 - y) * bufferWidth + x) * 4;
    let delta = 0;
    for (let c = 0; c < 4; c++) delta = Math.max(delta, Math.abs(a[at + c] - b[at + c]));
    if (delta) changed++;
    maxDelta = Math.max(maxDelta, delta);
  }
  return { changed, max_delta: maxDelta, pixels: area.width * area.height };
}

export function compareViews(gl: WebGLRenderingContext | WebGL2RenderingContext, canvas: HTMLCanvasElement,
  panes: { id: string; rect: Rect; draw(): void }[]) {
  const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight;
  if (gl.isContextLost() || W < 1 || H < 1) throw new Error('pixel comparison needs a live drawing buffer');
  const read = () => {
    const pixels = new Uint8Array(W * H * 4);
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    const error = gl.getError();
    if (error !== gl.NO_ERROR) throw new Error(`WebGL pixel comparison failed with error ${error}`);
    return pixels;
  };
  const before = read();
  for (const pane of panes) pane.draw();
  const after = read(), box = canvas.getBoundingClientRect();
  const strip = (canvas.getRootNode() as ParentNode).querySelector('.ws-strip')?.getBoundingClientRect().height ?? 0;
  const bandHeight = Math.round(strip * H / box.height);
  const clip = (v: number, limit: number) => Math.max(0, Math.min(limit, Math.round(v)));
  return Object.fromEntries(panes.map(({ id, rect }) => {
    const x = clip((rect.left - box.left) * W / box.width, W), y = clip((rect.top - box.top) * H / box.height, H);
    const right = clip((rect.left + rect.width - box.left) * W / box.width, W);
    const bottom = clip((rect.top + rect.height - box.top) * H / box.height, H);
    const band = Math.abs(y - bandHeight) <= 1 ? bandHeight : 0;
    return [id, {
      body: pixelDifference(before, after, W, H, { x, y, width: right - x, height: bottom - y }),
      band: pixelDifference(before, after, W, H, { x, y: 0, width: right - x, height: band }),
    }];
  }));
}
