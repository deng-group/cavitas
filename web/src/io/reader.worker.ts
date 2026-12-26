/** Reads one file off the page's thread: the module's address first, then one request at a time. */
import { loadReader, type Reader, type Request } from "./reader";

const page = self as unknown as { onmessage: (event: MessageEvent<string | Request>) => void; postMessage(answer: ArrayBuffer | string, transfer?: Transferable[]): void };
let reader: Promise<Reader>;
page.onmessage = async ({ data }) => {
  if (typeof data === "string") { reader = loadReader(data); reader.catch(() => {}); return; }
  try {
    const answer = (await reader)(data);
    page.postMessage(answer, [answer]);
  } catch (error) {
    page.postMessage((error as Error).message);
  }
};
