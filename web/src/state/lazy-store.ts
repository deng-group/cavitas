/** Defer a page-only store until it is actually used. Importing is inert. */
export function lazyStore<T extends object>(make: () => T): T {
  let value: T | undefined;
  const get = () => (value ??= make());
  return new Proxy(function () {} as unknown as T, {
    apply: (_target, self, args) => Reflect.apply(get() as (...args: unknown[]) => unknown, self, args),
    get: (_target, key) => Reflect.get(get(), key),
  });
}
