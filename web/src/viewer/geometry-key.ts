import type { SceneDocument } from "../types";

/** A viewer has no previous geometry to compare on its first build. Read the columns only when a replacement
 * actually arrives, and only until its first difference. Cavity-only replacements keep the same version. */
export class GeometryVersion {
  private document: SceneDocument | undefined;
  private version = 0;

  of(document: SceneDocument): string {
    const before = this.document;
    this.document = document;
    if (!before || (before !== document && !sameValue(geometryValues(before), geometryValues(document)))) this.version++;
    return String(this.version);
  }
}

function geometryValues(document: SceneDocument): unknown[] {
  const frames = document.frames ? Object.fromEntries(Object.entries(document.frames).filter(([key]) => key !== "cavityTrack")) : undefined;
  return [document.version, document.lattice, document.sites, document.mixedSites, document.guestIndices,
    document.bonds, document.crossBonds, document.declined, document.copies, document.parts, document.periodicContext, frames];
}

/** Exactly the value semantics of the existing digest: numeric arrays, non-finite/null entries, omitted fields. */
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  const empty = (value: unknown) => value === null || value === undefined || ["function", "symbol", "bigint"].includes(typeof value) || (typeof value === "number" && !Number.isFinite(value));
  if (empty(a) || empty(b)) return empty(a) && empty(b);
  if (typeof a !== "object" || typeof b !== "object") return false;
  const array = (value: unknown) => Array.isArray(value) || ArrayBuffer.isView(value);
  if (array(a) || array(b)) {
    if (!array(a) || !array(b)) return false;
    const left = a as ArrayLike<unknown>, right = b as ArrayLike<unknown>;
    if (left.length !== right.length) return false;
    for (let at = 0; at < left.length; at++) if (left[at] !== right[at] && !sameValue(left[at], right[at])) return false;
    return true;
  }
  const fields = (value: object) => Object.keys(value).filter((key) => {
    const item = (value as Record<string, unknown>)[key];
    return item !== undefined && typeof item !== "function";
  });
  const left = fields(a as object), right = fields(b as object);
  return left.length === right.length && left.every((key, at) => key === right[at] &&
    sameValue((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
}

/**
 * A digest of the data the atom, bond and cell layers consume: equal
 * for documents whose geometry is equal, whatever objects carry it, as
 * `JSON.stringify` of the same fields would be, without holding that string.
 */
export function geometryKey(document: SceneDocument): string {
  const digest = new Digest();
  digest.value(geometryValues(document));
  // The polyhedra are the polyhedron layer's own (`polyhedraKey` in viewport-state.ts): polyhedra arriving after
  // the scene opened (`state/lazy-polyhedra.ts`) rebuilt every atom and bond of a million-site scene with them.
  return digest.hex();
}

const NULL = 1;
const FALSE = 2;
const TRUE = 3;
const NUMBER = 4;
const STRING = 5;
const ARRAY = 6;
const OBJECT = 7;
const END = 8;

/**
 * Two independent 32-bit multiply-xor lanes over a stream of tagged values, in
 * the order and with the omissions of `JSON.stringify`: an object's undefined
 * and function properties are left out, an array's undefined element and a
 * number that is not finite read as null, and -0 reads as 0.
 */
class Digest {
  private a = 0x811c9dc5;
  private b = 0x01000193;
  private readonly bits = new DataView(new ArrayBuffer(8));

  word(value: number): void {
    this.a = Math.imul(this.a ^ value, 0x01000193) >>> 0;
    this.b = Math.imul((this.b + value) ^ (this.b >>> 15), 0x85ebca6b) >>> 0;
  }

  value(value: unknown): void {
    if (value === null || value === undefined) return this.word(NULL);
    if (value === true) return this.word(TRUE);
    if (value === false) return this.word(FALSE);
    if (typeof value === "number") {
      if (!Number.isFinite(value)) return this.word(NULL);
      this.word(NUMBER);
      this.bits.setFloat64(0, value === 0 ? 0 : value);
      this.word(this.bits.getUint32(0));
      return this.word(this.bits.getUint32(4));
    }
    if (typeof value === "string") {
      this.word(STRING);
      this.word(value.length);
      for (let at = 0; at < value.length; at += 1) this.word(value.charCodeAt(at));
      return;
    }
    if (ArrayBuffer.isView(value)) return this.numbers(value as unknown as ArrayLike<number>);
    if (Array.isArray(value)) {
      const items = value as ArrayLike<unknown>;
      this.word(ARRAY);
      this.word(items.length);
      for (let at = 0; at < items.length; at += 1) this.value(items[at]);
      return this.word(END);
    }
    if (typeof value === "object") {
      this.word(OBJECT);
      for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
        if (item === undefined || typeof item === "function") continue;
        this.value(key);
        this.value(item);
      }
      return this.word(END);
    }
    this.word(NULL);
  }

  /**
   * A typed array, element by element as `value` reads each number, in one loop: handing a million doubles one at a
   * time to `value` boxed every one of them, a hundred megabytes of garbage for one key.
   */
  private numbers(items: ArrayLike<number>): void {
    this.word(ARRAY);
    this.word(items.length);
    for (let at = 0; at < items.length; at += 1) {
      const item = items[at];
      if (!Number.isFinite(item)) {
        this.word(NULL);
        continue;
      }
      this.word(NUMBER);
      this.bits.setFloat64(0, item === 0 ? 0 : item);
      this.word(this.bits.getUint32(0));
      this.word(this.bits.getUint32(4));
    }
    this.word(END);
  }

  hex(): string {
    return this.a.toString(16).padStart(8, "0") + this.b.toString(16).padStart(8, "0");
  }
}
