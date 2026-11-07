# The frame store

## Demand

- "The goal is so that in an experiment, user don't need to download the molecular dynamics frame from the server
  and being able to view the frame remotely" *(user, 2026-10-21)*.
- "Make it like video where if drag it sync with new position" *(user, 2026-10-21)*.
- Million-site and 10⁷-site runs play without re-parsing the trajectory for every request.

## Behaviour

- In the Python package, `cavitas/studio/streams.py` is the encoder. The store keeps the exact bytes it built for each piece a page
  asks for, and serves them again from disk, in this process and every later one. Byte identity with today's wire
  format holds by construction: a stored piece is a piece `streams.py` sent.
- The root is `$CAVITAS_STORE`, else `~/.cache/cavitas/store`; a run's pieces are under `<root>/<RunId>/`. The package
  ships no other location.
- A piece is one file, `<root>/<RunId>/<kind>/<a>/<b>`, named by the request it answers: `chunk/<index>/<group>`,
  `frame/<frame>/<group>`, `shifts/<level>/<block>`, `gaps/<block>/0`. A file a piece rather than a zarr array: a
  piece is opaque gzip of its own length served verbatim, so a file needs no decoding, and a piece written under a
  temporary name and renamed into place is whole or absent.
- `RunId` is `spec/rust/columns.md`'s: the digest of the input's bytes. A `FrameFile` is its file; a `numpy.memmap` is
  its array, hashed as `"<dtype.str> <shape joined by commas>\n"` and its bytes. A digest is remembered in
  `<root>/digests.json` under the file's path, size and modification time, so a file is hashed once; that record is
  a shortcut, never the identity.
- `<root>/<RunId>/run.json` records the schema (`cavitas-store/1`), the `RunId`, the sources (name, bytes, sha256),
  frames, sites, and a digest of the layout the pieces were cut along: the wire formats (`CVC4`, `CVS2`, `CVG1`),
  the block and chunk lengths, the first frame, the tiles, the groups and the molecules. A folder whose record
  disagrees on anything but a source's name is refused with a warning that names the folder and the fields, and the
  run is served from its trajectory as before.
- Encoding ahead: when a stream is registered, a thread opens its store and builds every chunk, pyramid piece and gaps
  piece not yet on disk, the coarser pyramid levels first, then block by block. It builds only while no request is
  being answered and none has been for half a second, and stops when the view holding the stream goes. A seek's
  `frame` piece is kept when it is asked for and not built ahead.
- Resumable: an interrupted encode leaves whole pieces; the next one skips them.
- Only a run read from a file is kept. Frames made in the process, or an in-memory array, have nothing to read again
  and are served as before, with no store.
- Frames are read through one function, `streams.frames_of`: `cavitas_native.io.open_frames(path)` when the compiled
  layer has it, else the `FrameFile` or array as given. The `RunId` is always of the file, whichever reader parses
  it.

## Never

- A different wire format or silently incompatible encoder beside `streams.py`.
  The original Python-only encoder rule (2026-10-21) is explicitly extended by
  the user's native desktop demand (2026-10-23): `cavitas-store` may encode the
  same resources for the Python-free app, with exact kernel-byte oracles. See
  `../desktop/app.md` for bounded placement and strict cache reuse.
- Serving pieces from a folder whose record disagrees with the run.
- Deleting a store, or any piece of one, automatically.
- Building ahead while a page is waiting for a piece.

## Status

- 2026-10-23: the desktop adds a window-independent Rust encoder/store with the
  same schema and resource paths, without changing the Python store. Platform
  app caches use their app-cache directory; exact layout disagreement refuses
  reuse without modifying the older store. See `../desktop/app.md`.

- 2026-10-21: built in Python (`cavitas/studio/stream_store.py`). `rust/cavitas-store` is empty.
  Raw f64 coordinates are 24 B a site a frame. Every sampled piece served from the store (46 on M2, 204 on the 300 K
  run, first and last blocks and groups included) equals the piece built from the trajectory.
- A pyramid or gaps piece is gzipped with `mtime=0`. Byte 9 of every gzip header names an operating system:
  zlib writes its build's own code (3 on Linux, 19 on macOS, 10 on Windows). The native encoder pins 3, so its
  pieces are the Linux kernel's byte for byte wherever it was built; a kernel running on macOS or Windows still
  writes its own code there, which is harmless while stored pieces are opaque.
- The store has no size limit.

## Where it lives

`cavitas/studio/stream_store.py` (root, `RunId`, the record, pieces, encoding ahead); `cavitas/studio/streams.py`
(`FrameStream` reads and writes the store beside its memory cache; `frames_of`); `cavitas/studio/stream_serving.py`
(starts encoding ahead, says when the kernel is idle).

## Checks

- `tests/test_native_store.py`: every piece served from the store equals the piece `streams.py` builds, with the
  frames unreadable while serving; a piece asked for is read back by a new stream; an interrupted encode builds only
  what is missing; nothing is built while a page is answered; the same bytes under two names share a `RunId` and one
  changed byte does not; a disagreeing record is refused by name; frames held in the process are not kept.
- Slow: byte identity on a 300 K MD run of 104 sites and on a 1.1 M-site MD run, first, last and middle
  blocks and groups.
