# Rendering: the scene document at scale

## Demand

- A scene of 10⁶–10⁷ sites loads on a 16 GB laptop, and the page holds it in
  as little memory as the features allow. *(user, 2026-10-19: "optimize it so
  that its memory efficient as well")*
- The following wording was confirmed on the user's behalf, 2026-10-20, under
  the user's instruction to decide it that night:

> Scene-document version 10 permits large record collections to be represented
> by typed numeric columns embedded as base64 in JSON. New readers also accept
> the previously supported record-array documents and their existing
> missing-field behavior.
>
> Packing preserves every recorded coordinate, measurement, index, row order and
> optional-field distinction. Cartesian and fractional coordinates are both
> retained as binary64 values; neither is reconstructed from the other. Packing
> performs no rounding, quantization, bond perception, hull reconstruction or
> scientific recalculation, except that a document bound for a page, which
> only draws, carries its floats as binary32 (below).
>
> Numeric blocks declare their dtype and shape. Multi-byte values use
> little-endian order. Blocks are divided into independently decodable chunks
> of at most 65,536 rows. Readers validate decoded sizes, column lengths,
> offsets and index ranges before admitting a document.
>
> Large collections remain typed arrays in the browser. Feature code reads them
> through a shared accessor interface; opening a packed document does not
> materialize an object and coordinate arrays for every site.
>
> Existing saved documents remain readable. Newly saved pages contain their
> required static data and viewer code without a network dependency. Packing
> does not change trajectory interpolation, streamed-frame protocols, scene
> identity, linked operation ordering, or any visible feature.
>
> Document size is measured for the complete payload, including base64 and
> feature metadata. No fixed bytes-per-site target permits loss of precision or
> removal of features.

- **A scene of 10⁷ sites opens in a served page and in a notebook, on a
  laptop.** Its large columns travel as binary pages fetched after the page
  shell loads, over the served route and the notebook comm, instead of as
  base64 inside the HTML; the page holds a small manifest; a saved HTML scene
  stays self-contained; no full-text copy is held, and pages decode straight
  into typed arrays. Building such a scene in Python holds its sites, bonds and
  polyhedra as columns, with no Python object a site, using the native
  kernels. *(coordinator's brief, 2026-10-22: "Today it fails: the scene
  travels as an 827 MB text document. Build one complete binary loading path,
  measured.")*

## Behaviour

- **A page's floats are `f32`.** The user, 2026-10-21: "For displaying we can
  use f32 or less." A document packed for a page, a split page or a member or
  search answer (`packed(document, display=True)`) writes coordinates, boxes,
  bond lengths and strains as `f32` blocks, each rounded to nearest; a
  fractional coordinate that rounding would carry across a whole number is
  moved one `f32` step back, so every atom stays in the cell Python placed it
  in. The written `.cavitas.json`, which Python reads back, stays `f64`. The
  page keeps each column in the type it came in (`Floats`): an `f32` column
  is never widened, and a first frame that is the sites' cartesians is that
  same array. *(decided 2026-10-21; kept as `f32` since 2026-10-23, 66 MB at M2)*
- **Python keeps records.** `View.document` and `build_scene_document()` return
  `document["sites"][i]` as before. `cavitas/studio/document_codec.py` packs a
  document of `PACK_FROM_SITES` (10,000) sites or more where it leaves Python
  as text: the page, a split page, a member or search answer, and a written
  `.cavitas.json` (whose reader unpacks it). A smaller document is never
  packed.
- **What is packed:** sites (`symbols` in first-seen order, `symbolOf`,
  `cartesian` and `fractional` as `f64`, three a site), bonds (`ends` `u32`,
  `length` and `strain` `f64`, `order` `u8` with 0 for a record that had none)
  and the periodic context's per-site lists (`tracks` `u32`, and
  `fractionalLow`, `fractionalHigh`, `low` and `high` as `f64`, three a site;
  its other fields stay as written, with `count`, the document's sites, beside
  them). A box that is another column bit for bit but for at most a quarter
  of its rows travels as that column's name, and the rows that differ beside
  it as `{"same", "rows", "values"}` (just the name when none differ): `low`
  may name `sites.cartesian`, `high` may name `low` or `sites.cartesian`,
  `fractionalLow` may name `sites.fractional`, and `fractionalHigh` may name
  `fractionalLow` or `sites.fractional`; any other name is refused. A still
  atom's box is its own point and a one-frame scene's high box is its low one,
  so a streamed MD run's page at 104 k sites went from 33.9 to 24.0 MB.
  *(decided 2026-10-21)* A sequence's `frames.positions` that holds one frame
  equal, bit for bit, to the sites' cartesians in `Float32` (a streamed run's
  first frame) travels as `{"same": "sites.cartesian"}`, and the page reads it
  as that `Float32Array`: 17 MB of text, 12 MB gzipped, at 1.1 M sites.
  *(decided 2026-10-21)* A block of values wider than a byte carries
  `"planes": true`: each chunk holds its values' first bytes, then their
  second bytes, and so on, which gzip packs tighter (the 1.1 M MD page's
  coordinate, box and bond columns 95 -> 77 MB gzipped). Both sides write
  planes and read either layout. *(decided 2026-10-21)* Polyhedra travel as
  columns: `site` `u32`, `symbols` and `symbolOf` as the sites carry theirs,
  `vertexStart` and `faceStart` (`u32`, a solid each and one past the last:
  where its rows begin in the flat columns), `vertices` (three a vertex, `f64`
  as written or `f32` on a page; no vertex is rebuilt from the site it stands
  on, and the page keeps an `f32` column as `Float32Array`), `faces` (three
  indices into the solid's own vertices), and, where every record has them,
  `corners` (`i32`, the site and cell hop a vertex), `rules` with `ruleOf`,
  `bonded` and `declined`. Records holding any other field, or an optional
  field on some solids only, stay records. The 1.1 M MD page's 85,184
  polyhedra went from 51.5 MB of text, 17.7 MB at gzip level 1, to 23.6 MB
  and 5.3 MB on the page (31.8 and 7.2 MB in a scene file), and the page
  holds them in 18 MB of typed arrays where the records took 161 MB of heap. *(decided 2026-10-21)* Each carries
  `"columns": 1`. The context's `units` and `required` stay records, and so
  do the cross bonds of a written scene file (a page's travel as columns,
  below).
- **The page** decodes a document once, where it enters a scene's store
  (`decodeDocument`, `web/src/document/codec.ts`), in place, so the base64
  text is not kept beside the columns: sites become a `SiteTable` read only
  through `sitesOf` (`web/src/document/sites.ts`), and bonds a `BondTable`
  read only through `bondsOf` (`web/src/document/bonds.ts`), which numbers the
  cell's bonds and then the cross bonds as one list, so code that keeps a bond
  keeps its number. The context's lists become typed arrays read only through
  `envelopeOf` (`web/src/document/context.ts`), and polyhedra a
  `PolyhedronTable` read only through `polyhedraOf`
  (`web/src/document/polyhedra.ts`), a solid, face or vertex by number; the
  hull meshes are written straight into typed arrays. Where the page sends a document on as text (a linked
  window, a synchronized copy) it packs the tables again (`encodeDocument`).
- **The page carries the scene as a JSON data block**
  (`<script type="application/json" id="cavitas-scene">`, `scene_page` in
  `cavitas/studio/web.py`), which the page reads once into
  `window.__CAVITAS_SCENE__` and removes (`web/src/served.ts`), before any other
  module runs. A script assigning the global stayed held whole by the browser's
  engine after it ran: at 1.1 M sites the page's renderer held 935 MB that way
  and 739 MB with the data block. A page that assigns the global itself still
  opens; a linked window copied from a page whose block is gone is written the
  live scene as an assignment (`link/open.ts`).
- **A large scene's columns may travel beside the page, as binary pages**
  *(designed 2026-10-22 by the implementing agent under the brief above)*.
  - *Which pages fetch.* A page delivered where the kernel answers it fetches:
    `View.serve` (`frames` relative to the page, the route it already mounts),
    the notebook widget (over the widget's comm, as a streamed run's pieces go,
    racing the kernel's loopback route while a cell blocks the comm), and a
    linked window's session. Every other page is self-contained as before: a
    popup (its process may end before the browser asks), loose HTML in a
    notebook (`_repr_html_`, saved with the notebook), stills, movies and a
    split page. A written `.cavitas.json` is unchanged.
  - *What travels as pages.* Every block of 64 KiB or more
    (`PAGE_FROM_BYTES`) of a document packed for such a page: in practice the
    sites' `symbolOf`, `cartesian` and `fractional`, the bonds' columns, the
    cross bonds' columns, the polyhedra's, and `metalSites`, which a page
    carries as one `u32` block (6 MB of the manifest at 10⁷ as a list). Such a block is
    `{"dtype", "shape", "piece": k, "planes"?}` in place of its `chunks`: block
    `k` of the scene, cut into pages of `PAGE_ROWS` (2²⁰) rows, page `j`
    holding rows `[j·2²⁰, (j+1)·2²⁰)`, laid out as a chunk is (planes
    included), gzipped on the wire. A smaller block keeps its base64 chunks, so
    the manifest is the document with its large blocks named, not sent.
  - *The manifest.* The document carries `"pieces": {"token", "urls", "rows",
    "pages", "bytes"}`: the scene's token, where to ask (as a streamed run's
    `urls`: the served route first, the kernel's own loopback route after),
    the rows a page, the number of pages and their raw bytes. A page is asked
    for as `scene/<k>/<j>` under the token, through the same `/frames` route
    and the same comm carrier a streamed run's chunks use
    (`stream_serving.py`, `comm_pieces.py`); the kernel holds the blocks as the
    arrays they are and gzips a page when asked, for as long as the view that
    made them lives.
  - *Cross bonds as columns.* A document packed for a page carries its cross
    bonds as columns too, as the bonds are, with `image` (`i32`, three a bond)
    beside them; the page reads them through `bondsOf`, after the cell's bonds,
    as before. A written scene file keeps them as records.
  - *Loading.* `served.ts` reads the manifest; before the application starts,
    `document/pieces.ts` fetches every page, several at a time, and writes each
    straight into the typed array its column decodes into, of the column's
    own type, and no text of the scene exists in the page at any time. The block then holds its values, and `decodeDocument` validates and
    adopts them as it does decoded chunks. A page that cannot be fetched stops
    the page with a message naming the scene and the route, rather than
    drawing a partial scene.
    *Since 2026-11-04* (`../desktop/launch.md`, user "a a a"), this rule stands, and the first picture waits
    for every page, bonds included. The one exception is polyhedra in the app and in a live `View`: they are
    built when shown, and the document says it carries none yet (`polyhedraBuilt: false`).
    - **A file opened in a browser never has them** (`../library/io.md`): every document of it, a changing run's
      frames included, says `polyhedraBuilt: false`, and the request for them is refused with that reason.
    - **The reply is the block.** A deferred polyhedra reply is the document's `polyhedra` block, packed as the
      document would have carried it: the columns and pages the codec already defines, never records.
    - **It is validated like a document.** The page admits the reply only through the codec's polyhedra decoder,
      which checks sizes, offsets and index ranges and refuses by the column's name. It then replaces the empty
      list and drops `polyhedraBuilt`.
    - **A failed fetch keeps the scene.** A deferred polyhedra fetch that fails, unlike any other piece, leaves the
      scene drawn. Its notice names the scene and the route, and the polyhedra are asked for again the next time
      they are turned on.
    - **Copies get them whole.** A synchronized window or linked copy is sent the document with its polyhedra
      built, because the session builds them before the copy is written, so a copy never has to ask.
    - **`polyhedraBuilt: false` is live state only.** It never appears in a written `.cavitas.json`, a static
      export, a still, or a member or search answer, and the codec refuses it there. Absent means built.
    - **Parts still get theirs at open.** A part that asks for polyhedra (`../figure/polyhedra.md`) has them built
      at open. Today the app's documents carry no parts, and a live `View` that takes parts builds its polyhedra
      eagerly.
    - **Python follows the same shape.** When the live `View` goes lazy, it serves the same block over the
      `/frames` route and the comm, as scene pieces are served.
      *Since 2026-11-04:* a document of `RECORDS_FROM_SITES` sites or more finds its polyhedra's corners when it is
      built and solves the hulls the first time anything reads them (`records.DeferredPolyhedra`). A written file,
      an export, a still, a copy and a member or search answer read them, so they carry them whole, the same bytes
      as before. A View whose part asks for polyhedra (`polyhedra` or `polyhedra_color`) solves them at open. The
      served page and the notebook widget can be sent none, with `polyhedraBuilt: false`; the kernel then answers
      `frames/<token>/polyhedra.json` with `{"polyhedra": <the block>, "pieces"?}`, built once, its large columns
      as pages under the same token. A synchronized window gets them whole.
      - Since 2026-11-04 the page Python serves asks: `html-main.tsx` watches `polyhedraBuilt` and fetches
        `polyhedra.json` over the route or comm its pages came by. A synchronized window written from the page
        loads them first, after reserving its window, so the copy is whole.
  - *Python at 10⁷.* A document of `RECORDS_FROM_SITES` (10,000) sites or more
    holds `sites`, `bonds`, `crossBonds` and `polyhedra` as column-backed
    sequences (`cavitas/studio/records.py`): `document["sites"][i]` is the same
    record, made when asked; the packer reads the columns. Its declined
    contacts read a neighbour list of only the pairs inside their own pair's
    band, from the native bond kernel given the widened table, each distance
    computed with pymatgen's arithmetic; the bonds come from the native kernel.
    Both give the document a pymatgen neighbour list gives, byte for byte
    (S2, and S2 jittered by 0.08 and 0.2 Å with 55,209 declined contacts),
    except that two images of one pair at exactly one length are listed in the
    kernel's order rather than in pymatgen's search order.
  - *Built natively* *(brief, 2026-10-22: "View() at S4 in at most 60 s and at
    most 3 GB peak, with byte-identical scene documents")*. With
    `cavitas_native` installed, a large scene's bonds and near misses come from
    one search (`geometry.contacts`); its components and assembly shifts from
    one walk (`geometry.components`); the drawn and cross rows, plain bond
    lengths and pair strains, and whether a declined pair is a bond angle's far
    corner, from `geometry.drawn_rows`, `bond_lengths`, `bond_strains` and
    `joined`; and its coordination polyhedra from `geometry.polyhedron_corners`
    and `geometry.polyhedra`, which run the Qhull scipy 1.18.0 vendors (2020.2)
    with scipy's options and read its facets as `ConvexHull` does. Each is the
    value its Python oracle gives, to the bit; the oracle stays the path taken
    without `cavitas_native`. Columns are allocated once at full size, tables
    are `int32`, and the bond table and components are dropped once read.
- Trajectory frames, presence masks and streamed chunks keep their own formats.
- **A density** travels as the document's `volume` record of packed blocks (`rendering/volume-data.md`): the cloud's points, each level's mesh, never the grid. *(2026-10-29)*

## Never

- A fetching page that also carries its large blocks as base64, or holds the
  text of its scene at all.

- A proxy that pretends a table is an array of site objects.
- Reading `document.sites`, `document.bonds` or `document.polyhedra` other than
  through `sitesOf`, `bondsOf` and `polyhedraOf`, or a context's `tracks`, `low`, `high`, `fractionalLow` or
  `fractionalHigh` other than through `envelopeOf`; all are unions so the
  compiler names such a reader.

## Status

S2, S3 and S4 are the ALF cell tiled to 1.1 M, 3.4 M and 10.1 M sites.

- The native build's documents are byte for byte the columns build's at S2 and on a corpus of
  the repository's structures, jittered and with CO2 guests, under each
  polyhedra rule.
- At S2 the fetching page draws today's picture: 0 pixels differ, fitted,
  turned and close, with WebGL and with WebGPU asked for.
- Asked for WebGPU, the fitted S2 and S4 views are refused to WebGL by the
  coverage pass (atoms under the size rule).
- **Not met at 10⁷:** the renderer's peak is past the laptop's 4–5.5 GB free
  (`webgpu.md`). A popup and a split page of 10⁷ sites carry their scene
  as text and do not open.

## Checks

- `tests/test_viewer_document_codec.py` and `web/scripts/codec.test.ts`: the same
  fixture packed by Python and read by the page, bit for bit, `-0.0` and
  missing `order` included, the periodic context with them; malformed columns,
  a context covering another number of sites and a track past the last site
  refused. Polyhedra the same way, with every optional field kept present or
  absent; offsets that go back, a face past its solid's vertices and a corner
  past the last site refused by the column's name; records the columns cannot
  say left as records.
- `web/scripts/polyhedra.test.mjs` (in `pnpm test:scene`): the framework cell
  of `polyhedra.fixture.json`, written by `tests/test_viewer_document_codec.py`,
  drawn from records and from columns, pixel for pixel the same, and different
  from the same scene with polyhedra off.
- `web/scripts/sites.test.ts` and `bond-accessor.test.ts`: records and a table
  read the same; an old bare bond pair reads as an unstrained single bond.
- `web/scripts/picture-diff.mjs` with `DOCUMENTS=` a packed and an unpacked copy
  of one scene: identical.
- `tests/test_native_scene.py`, `test_native_topology.py` and
  `test_native_polyhedra.py`: every native step against its Python oracle, to
  the bit (hulls against scipy's `ConvexHull`, near-miss distances against
  pymatgen's neighbour list), and a 13,000-site scene, still and jittered,
  packed the same with every native path switched off.
- `tests/test_viewer_records.py`: a 13,000-site jittered ALF built with its
  records as columns and its near misses from the native kernel packs to the
  scene file records and a pymatgen neighbour list give, byte for byte, and
  the bond check says the same words.
- `tests/test_viewer_scene_pieces.py`: the blocks a fetching page names are
  served by token as the values its text would carry, page by page; a page
  past the last or an unknown token is 404; only a fetching delivery leaves
  its columns out; cross bonds and metal sites as page columns.
- `web/scripts/pieces.test.ts`: pages fetched and unplaned into the
  sites' table read as Python's values; a missing or short page is refused by
  its column; a block never fetched is refused when read; cross bond tables
  read through `bondsOf` as their records.
- `web/scripts/scene-load.bench.mjs` (served) and `notebook-load.bench.mjs`
  (JupyterLab) on S2–S4, with `--pictures` against today's page at S2.
