# @cavitas/core

Apache-2.0 · ESM · Node and browser · no DOM, React or three.js.

```sh
pnpm add @cavitas/core
```

For an unpublished checkout, use `pnpm add ./cavitas-core-0.2.0.tgz`.

```js
import { readFile } from 'node:fs/promises';
import { validateManifest, validateDocument, decodeDocument, sitesOf } from '@cavitas/core';
const manifest = JSON.parse(await readFile('export/manifest.json', 'utf8'));
validateManifest(manifest);
const { scene } = JSON.parse(await readFile('export/document.json', 'utf8'));
validateDocument(scene);
// For paged scenes, await loadDocumentPieces(scene, diskSource) first.
console.log(sitesOf(decodeDocument(scene)).length);
```

The complete paged-store example is `examples/npm/core/read.mjs` in the checkout.

Public API: `SceneDocument`, site/bond/vector types, `Settings`; `encodeDocument`,
`decodeDocument`, `sitesOf`, `validateDocument`, `validateDocumentVersion`, `DOCUMENT_VERSION`;
`Resource`, `Source`, `SourceInfo`, `kernelSource(baseUrl)`, `staticSource(baseUrl)`,
`resourcePath`, `resourceFor`, `responseBytes`, `loadDocumentPieces`;
`Manifest`, `ResourceDigest`, `STORE_FORMAT`, `validateManifest`,
`validateResourceBytes`, `validateStreamResource`.

A Source reads one Resource with an AbortSignal and returns uncompressed bytes;
`info()` names random access and latency. Optional prefetch and byte subscriptions
provide hints and accounting. HTTP adapters transparently expand gzip.
`loadDocumentPieces` fills paged wire columns in place; `decodeDocument` adopts
them as typed tables. The manifest describes the stored, possibly gzipped bytes,
so verify its hashes before decompression when checking integrity.

Unsupported document versions or export formats name the found version and
recommend upgrading cavitas or re-exporting. Invalid resources name the resource,
actual/expected bytes and matching-source remedy. The codec validates packed
column shapes and lengths. No renderer, store internals or worker protocol is
part of this package's API.
