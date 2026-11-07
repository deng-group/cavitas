/** Populated by the HTML entry before its application graph is loaded. Library imports leave it empty. */
let opening: Readonly<Record<string, unknown>> = {};
export function setHtmlBoot(values: Readonly<Record<string, unknown>>): void { opening = values; }
export function htmlBoot<T = unknown>(key: string): T | undefined { return opening[key] as T | undefined; }
export function htmlValues(): Readonly<Record<string, unknown>> { return opening; }
