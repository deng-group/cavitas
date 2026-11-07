import type { Source, Manifest, SceneDocument } from '@cavitas/core';
import { staticSource, validateManifest, decodeDocument } from '@cavitas/core';
const source: Source = staticSource('./export/');
const manifest: unknown = {};
validateManifest(manifest);
const checked: Manifest = manifest;
function decode(scene: SceneDocument) { return decodeDocument(scene); }
void source; void checked; void decode;
