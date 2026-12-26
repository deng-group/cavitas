import type { Uniforms } from "./drawer-context";

/** The first `length` numbers of a uniform held as a three.js vector or colour, a list or a typed array; zeros where the material has none. */
export function vector(uniforms: Uniforms, name: string, length: number): number[] {
  const held = uniforms[name]?.value as { toArray?: () => number[] } | ArrayLike<number> | null | undefined;
  if (held === null || held === undefined) return new Array<number>(length).fill(0);
  const numbers = "toArray" in Object(held) ? (held as { toArray(): number[] }).toArray()
    : Array.isArray(held) || ArrayBuffer.isView(held) ? Array.from(held as ArrayLike<number>) : [];
  if (!numbers.length || numbers.some((number) => typeof number !== "number"))
    throw new Error(`cavitas: WebGPU cannot read the uniform "${name}" as a vector`);
  return numbers.concat([0, 0, 0, 0]).slice(0, length);
}
