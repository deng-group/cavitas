# @cavitas/studio

The studio component (formerly `@cavitas/viewer`, which still installs and re-exports this package).

MIT · ESM · independent mounts and an explicitly registered custom element.
React and React DOM are bundled; the host does not install them.

```sh
pnpm add @cavitas/studio
```

For the unpublished checkout, install the core and viewer tarballs together.

```js
import { mount } from '@cavitas/studio';
const host = document.querySelector('#viewer'); // width:640px; height:480px
const handle = mount(host, scene);
await handle.ready;
handle.set({ frame: 0 });
handle.dispose();
```

Or use the element:

```js
import { defineCavitasStudio } from '@cavitas/studio';
defineCavitasStudio();
const el = document.createElement('cavitas-studio');
el.style.cssText = 'display:block;width:640px;height:480px';
el.scene = scene; // property, never a JSON attribute
el.options = { theme: 'dark' };
document.body.append(el);
await el.handle.ready;
```

Public API: `mount(host, scene, options?)`, `defineCavitasStudio()`, `Handle`,
`Options`, `ViewState`, plus the core Source adapters and public data types.
`Options` accepts source, theme, settings and workerFactory. The default composer
is a shipped ES module worker resolved relative to the package; custom factories
override it. Use a bundler supporting worker URL assets (the examples use Vite).

`Handle` has ready, snapshot(), set(patch), seek(frame, signal?),
on('frame'|'selection'|'ready'|'error', callback), and dispose(). Unsubscribe with
the function returned by on(). Dispose cancels work, listeners and workers and
releases graphics resources. The element owns this lifecycle on connection,
scene changes and disconnection. Imports are inert, including in Node; mount and
registration require a browser. Keyboard focus, theme and shadow styles belong
to the host; mounts share one GPU context per document.

A host with zero width or height is refused with its measured size and advice to
set dimensions before mounting. Unsupported scenes name their version and the
upgrade/export remedy. Invalid Source data names its resource and expected bytes;
ready rejects or an error event reports asynchronous failures. Core's manifest
validation names unsupported export formats.

See `examples/npm/element` for a complete tarball-installed example.
