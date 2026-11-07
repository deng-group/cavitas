/** Independent byte oracle for the small GL fixtures (the app uses measure-pixels.ts). */
export function pixelDifference(a: Uint8Array, b: Uint8Array, W: number, H: number,
  area: { x: number; y: number; width: number; height: number }) {
  const left = new Uint32Array(a.buffer, a.byteOffset, a.length / 4), right = new Uint32Array(b.buffer, b.byteOffset, b.length / 4);
  let changed = 0, max_delta = 0;
  for (let y = area.y; y < area.y + area.height; y++) for (let x = area.x; x < area.x + area.width; x++) {
    const at = (H - 1 - y) * W + x;
    if (left[at] === right[at]) continue;
    changed++;
    for (let c = 0; c < 4; c++) max_delta = Math.max(max_delta, Math.abs(a[at * 4 + c] - b[at * 4 + c]));
  }
  return { changed, max_delta, pixels: area.width * area.height };
}
