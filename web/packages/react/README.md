# @cavitas/react

MIT · ESM · a thin custom-element wrapper, compatible with React 18 and 19.
The only peer dependency is `react >=18`. The viewer bundles its own renderer.

```sh
pnpm add @cavitas/react react
```

For the unpublished checkout, install all three tarballs together.

```tsx
import { CavitasViewer } from '@cavitas/react';
<CavitasViewer scene={scene} options={{ theme: 'dark' }}
  style={{ display: 'block', width: 640, height: 480 }} />
```

Public API: `CavitasViewer` and `CavitasViewerProps` (scene, options, className,
style). Scene/options pass as element properties, including on React 18. The
wrapper explicitly registers the element after mount; disconnecting releases its
viewer. No renderer objects cross between the host's React and the element.
Importing is safe during server rendering; rendering the scene needs a browser.

Give the element a nonzero size. The underlying viewer names zero dimensions,
unsupported scene versions and invalid Source bytes, with the corresponding
size, upgrade or matching-source remedy. Core validates static manifest versions.
See the tarball-installed `examples/npm/react18` and `examples/npm/react19` apps.
