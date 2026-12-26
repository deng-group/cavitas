# Examples installed from tarballs

From the checkout root, build and pack (nothing is published):

```sh
cd web
pnpm build:packages
node scripts/pack-packages.mjs
```

`open-file` needs no data: drop a CIF or XYZ file on its page.

Prepare example data with `python web/scripts/package-fixtures.py` from the checkout root. The element,
React 18 and React 19 examples each load that exported scene, using exactly the
packages in `web/artifacts/`. In each example directory:

```sh
pnpm install --offline
pnpm build
pnpm exec vite --host 127.0.0.1 --port 9700
```

For Node, in `examples/npm/core`:

```sh
pnpm install --offline
pnpm build
node dist/read.mjs ../../../web/artifacts/fixtures/large
```

The Node example validates the manifest and document, reads gzip scene pages
from disk through a Source, and decodes the same packed columns the viewer uses.
`node web/scripts/packages.test.mjs` installs, builds, typechecks and runs all
examples and measures disposal. Run browser checks on the held GPU node.
