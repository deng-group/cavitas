/** Array-compatible view of columns for the infrequent readers of membership (picking, fitting and exports): each element is made when it is read. */
export function columnArray<T>(length: number, read: (index: number) => T): T[] {
  const target: T[] = [];
  return new Proxy(target, {
    has: (_, key) => typeof key === "string" && /^\d+$/.test(key) ? Number(key) < length : key in target,
    get: (_, key) => {
      if (key === "length") return length;
      if (key === Symbol.iterator) return function* () { for (let at = 0; at < length; at++) yield read(at); };
      if (key === "forEach") return (take: (value: T, at: number) => void) => { for (let at = 0; at < length; at++) take(read(at), at); };
      if (typeof key === "string" && /^\d+$/.test(key)) { const at = Number(key); return at < length ? read(at) : undefined; }
      return Reflect.get(target, key);
    },
  });
}
