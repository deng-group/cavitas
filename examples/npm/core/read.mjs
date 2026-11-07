// Import and run the packed core in a process with no browser globals.
import { readFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
for (const name of ['window', 'document', 'HTMLElement', 'customElements'])
  Object.defineProperty(globalThis, name, { get() { throw new Error(`accessed ${name}`); } });
const { validateManifest, validateDocument, decodeDocument, loadDocumentPieces, resourcePath, responseBytes, sitesOf } = await import('@cavitas/core');
const folder = resolve(process.argv[2]);
const read = async (path) => {
  const file = resolve(folder, path);
  if (!file.startsWith(folder + sep)) throw new Error('resource leaves export folder');
  const bytes = await readFile(file);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
};
const manifest = JSON.parse(new TextDecoder().decode(await read('manifest.json')));
validateManifest(manifest);
const { scene } = JSON.parse(new TextDecoder().decode(await read('document.json')));
validateDocument(scene);
const source = {
  info: () => ({ randomAccess: true, latency: 'disk' }),
  async read(key, signal) {
    signal.throwIfAborted();
    return responseBytes(new Response(await read(resourcePath(key))));
  },
};
if (scene.pieces) await loadDocumentPieces(scene, source);
console.log(JSON.stringify({ format: manifest.format, sites: sitesOf(decodeDocument(scene)).length }));
