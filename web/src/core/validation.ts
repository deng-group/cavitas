import type { SceneDocument } from "../types";

export const DOCUMENT_VERSION = 10;
export function validateDocumentVersion(version: unknown): void {
  if (!Number.isInteger(version) || (version as number) < 1 || (version as number) > DOCUMENT_VERSION)
    throw new Error(`cavitas: unsupported scene document version ${String(version)}; supported versions are 1–${DOCUMENT_VERSION}. Upgrade cavitas or export the scene with a supported version.`);
}

/** Validate the envelope before allocating a renderer; column validation stays in the codec. */
export function validateDocument(value: unknown): asserts value is SceneDocument {
  if (!value || typeof value !== "object") throw new Error(`cavitas: scene document is ${String(value)}; supply a scene document exported by cavitas.`);
  const version = (value as SceneDocument).version;
  validateDocumentVersion(version);
  const scene = value as SceneDocument;
  const matrix = scene.lattice?.matrix;
  if (!Array.isArray(matrix) || matrix.length !== 3 || !matrix.every((row) => row.length === 3 && row.every(Number.isFinite)))
    invalid("lattice.matrix", matrix, "supply a finite, invertible 3 by 3 lattice");
  const [a,b,c] = matrix;
  const det = a[0]*(b[1]*c[2]-b[2]*c[1]) - a[1]*(b[0]*c[2]-b[2]*c[0]) + a[2]*(b[0]*c[1]-b[1]*c[0]);
  if (!Number.isFinite(det) || det === 0) invalid("lattice determinant", det, "supply an invertible lattice");
  if (!scene.sites || typeof scene.sites !== "object") invalid("sites", scene.sites, "supply site records or packed columns");
  const count = Array.isArray(scene.sites) ? scene.sites.length : scene.sites.count;
  if (!Number.isSafeInteger(count) || count < 0) invalid("sites.count", count, "supply a nonnegative integer site count");
  if (Array.isArray(scene.sites)) {
    for (const [index, site] of scene.sites.entries()) {
      for (const key of ["cartesian", "fractional"] as const)
        if (!Array.isArray(site[key]) || site[key].length !== 3 || !site[key].every(Number.isFinite))
          invalid(`sites[${index}].${key}`, site[key], "supply three finite coordinates per site");
    }
  }
  for (const key of ["bonds", "crossBonds"] as const) {
    const bonds = scene[key];
    if (Array.isArray(bonds)) for (const bond of bonds)
      if (![bond.start, bond.end].every((site) => Number.isInteger(site) && site >= 0 && site < count))
        invalid(key + " endpoints", [bond.start, bond.end], `use site indices from 0 to ${count-1}`);
  }
  for (const key of ["angles", "offset"] as const) {
    const value = scene.camera?.[key];
    if (value !== undefined && (value.length !== 3 || !value.every(Number.isFinite)))
      invalid("camera." + key, value, "supply three finite numbers");
  }
  const zoom = scene.camera?.zoom;
  if (zoom !== undefined && (!Number.isFinite(zoom) || zoom <= 0)) invalid("camera.zoom", zoom, "supply a finite zoom greater than zero");
  if (scene.frames && (!Number.isSafeInteger(scene.frames.count) || scene.frames.count < 1 || scene.frames.sites !== count))
    invalid("frames count/sites", [scene.frames.count, scene.frames.sites], "supply a positive frame count and the scene's site count");
}

function invalid(field: string, found: unknown, fix: string): never {
  throw new Error(`cavitas: scene ${field} is ${JSON.stringify(found)}; ${fix}, or rebuild the scene with cavitas.`);
}

/** Checked where the consumer knows the expected layout, never guessed by an HTTP adapter. */
export function validateResourceBytes(resource: string, bytes: ArrayBuffer | Uint8Array, expected: number): void {
  if (bytes.byteLength !== expected)
    throw new Error(`cavitas: Source resource ${resource} returned ${bytes.byteLength} bytes, expected ${expected}; use the Source matching this scene or export it again.`);
}

/** Refuse malformed stream envelopes before typed-array readers see them. */
export function validateStreamResource(path: string, bytes: ArrayBuffer): void {
  if (path.startsWith("scene/")) return; // Column shape owns this check.
  const route = path.split("/")[0];
  const expected = ({ chunk: "CVC4", frame: "CVC4", shifts: "CVS2", pyramid: "CVS2", gaps: "CVG1", whole: "CVW2", boxes: "CVB1" } as Record<string, string>)[route];
  if (!expected) return;
  const found = new TextDecoder().decode(bytes.slice(0, 4));
  const header = expected === "CVC4" ? 24 : expected === "CVG1" ? 12 : expected === "CVS2" ? 20 : 16;
  if (found !== expected || bytes.byteLength < header)
    throw new Error(`cavitas: Source resource ${path} returned ${bytes.byteLength} bytes with header ${JSON.stringify(found)}, expected ${expected} and at least ${header} bytes; use the Source matching this scene or export it again.`);
  const view = new DataView(bytes);
  if (expected === "CVC4") {
    const frames = view.getUint32(12, true), members = view.getUint32(16, true), tiles = view.getUint32(20, true);
    validateResourceBytes(path, bytes, 24 + tiles * 28 + frames * tiles * 12 + frames * members * 6);
  } else if (expected === "CVS2") validateResourceBytes(path, bytes, 20 + view.getUint32(12, true) * view.getUint32(16, true) * 3 * 4);
  else if (expected === "CVG1") validateResourceBytes(path, bytes, 12 + view.getUint32(8, true) * 4);
  else if (expected === "CVW2") validateResourceBytes(path, bytes, 16 + view.getUint32(8, true) * 3 * 2);
  else if (expected === "CVB1") validateResourceBytes(path, bytes, 16 + view.getUint32(8, true) * 8 * 4);
}
