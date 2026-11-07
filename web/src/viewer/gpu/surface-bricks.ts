/** Conservative extrema, including the trilinear footprint at a brick boundary. Texture axes are x,y,z. */
export const SURFACE_BRICK = 8;
export function surfaceBricks(data: Uint8Array, shape: readonly [number, number, number], curve: boolean) {
  const [nx, ny, nz] = shape;
  const size = shape.map(n => Math.ceil(n / SURFACE_BRICK)) as [number, number, number];
  const channels = curve ? 4 : 1;
  const low = new Uint8Array(size[0] * size[1] * size[2] * channels).fill(255);
  const high = new Uint8Array(low.length);
  for (let z = 0; z < size[2]; z++) for (let y = 0; y < size[1]; y++) for (let x = 0; x < size[0]; x++) {
    const at = ((z * size[1] + y) * size[0] + x) * channels;
    for (let k = z * SURFACE_BRICK - 1; k < Math.min(nz, (z + 1) * SURFACE_BRICK) + 1; k++) {
      for (let j = y * SURFACE_BRICK - 1; j < Math.min(ny, (y + 1) * SURFACE_BRICK) + 1; j++) {
        for (let i = x * SURFACE_BRICK - 1; i < Math.min(nx, (x + 1) * SURFACE_BRICK) + 1; i++) {
          const source = ((((k+nz)%nz) * ny + (j+ny)%ny) * nx + (i+nx)%nx) * 4;
          for (let c = 0; c < channels; c++) { low[at + c] = Math.min(low[at + c], data[source + c]); high[at + c] = Math.max(high[at + c], data[source + c]); }
        }
      }
    }
  }
  return { size, low, high };
}
