interface Tauri {
  core: { invoke<T>(command: string, args?: Record<string, unknown>): Promise<T>; convertFileSrc(path: string, protocol: string): string };
  event: { listen<P = unknown>(type: string, fn: (event: { payload: P }) => void): Promise<() => void> };
  window: { getCurrentWindow(): { label: string; isFullscreen(): Promise<boolean>; isMaximized(): Promise<boolean>; minimize(): Promise<void>; toggleMaximize(): Promise<void>; close(): Promise<void>; onResized(fn: () => void): Promise<() => void> } };
}
export const tauri = (window as unknown as Window & { __TAURI__: Tauri }).__TAURI__;
export const invoke = <T>(command: string, args?: Record<string, unknown>) => tauri.core.invoke<T>(command, args);

/** The system's open dialog: one path, or several with `multiple`. */
export async function choose(title = "Open", multiple = false): Promise<string[]> {
  const result = await invoke<string | string[] | null>("plugin:dialog|open", { options: { title, directory: false, multiple } });
  return result === null ? [] : Array.isArray(result) ? result : [result];
}

export const isMac = navigator.userAgent.includes("Mac");
/** On Windows the app draws its own caption buttons and has no menu bar. */
export const isWindows = navigator.userAgent.includes("Windows");

/** The first window: the one an agent drives and the system's presentation applies to. */
export const isFirstWindow = tauri.window.getCurrentWindow().label === "main";
