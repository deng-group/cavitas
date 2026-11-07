import { pickedStore, type ExportStore } from "./store";

/** This screen exists only because file: pages cannot fetch their siblings. */
export function pickFolder(open: (store: ExportStore) => Promise<void>): void {
  const picker = document.querySelector<HTMLElement>("#folder-picker")!;
  const input = picker.querySelector<HTMLInputElement>('input[type="file"]')!;
  const status = picker.querySelector<HTMLElement>('[role="status"]')!;
  const accept = async (files: FileList | File[]) => {
    status.textContent = "Opening…";
    try { await open(pickedStore(files)); picker.remove(); }
    catch (error) { status.textContent = (error as Error).message; }
  };
  input.addEventListener("change", () => { if (input.files?.length) void accept(input.files); });
  const system = window as unknown as { showDirectoryPicker?: () => Promise<FileSystemDirectoryHandle> };
  const button = picker.querySelector<HTMLButtonElement>("button")!;
  if (system.showDirectoryPicker) {
    button.hidden = false;
    button.addEventListener("click", async () => {
      try {
        const root = await system.showDirectoryPicker!();
        const files: File[] = [];
        const walk = async (directory: FileSystemDirectoryHandle, prefix: string): Promise<void> => {
          // entries is present in browsers implementing the File System Access API.
          const entries = directory as unknown as { values(): AsyncIterable<FileSystemHandle> };
          for await (const entry of entries.values()) {
            if (entry.kind === "directory") await walk(entry as FileSystemDirectoryHandle, `${prefix}${entry.name}/`);
            else {
              const file = await (entry as FileSystemFileHandle).getFile();
              Object.defineProperty(file, "webkitRelativePath", { value: `${root.name}/${prefix}${file.name}` });
              files.push(file);
            }
          }
        };
        await walk(root, "");
        await accept(files);
      } catch (error) { if ((error as Error).name !== "AbortError") status.textContent = (error as Error).message; }
    });
  }
  picker.hidden = false;
}
