# A ten-million-site run read from a disk beside the page

## What the user asked for

- "When the data are local, e.g. on gpu read on disk", a 10 M MD run plays at 30 frames a second: the kernel and
  the browser on one machine, the run read from that machine's disk, nothing over a network between them. *(user,
  2026-10-23)*
- "This also applies to laptop, if load offline on disk": the same on the user's laptop, with the kernel on
  the laptop reading the run from its own disk over localhost. *(user, 2026-10-23)*
- The renderer of a 10 M run on the laptop stays at 2 GB or less, without the DevTools copy. "dont lose the progress
  we got": 2 GB is the bar for done, not an allowance; a footprint already lower is never raised. *(user, 2026-10-23)*
- Over the SSH tunnel, 10 M is played frame by frame: 30 frames a second is not expected there. A frame whose pieces
  have arrived still plays, however slowly, and what the page holds stays bounded. *(coordinator, 2026-10-23)*

## Whole frames *(decided under delegation, 2026-10-23)*

- **Past 2 × 10⁶ sites the kernel serves every frame whole** (`cavitas/studio/stream_whole.py`,
  `whole/<frame>/0`, `CVW1`): each tile's origin and span at that frame, then every site's three 16-bit integers in
  the groups' order, the page's packing byte for byte (`gl/packed-positions.ts`). Built with array arithmetic once,
  kept in the run's store on the kernel's disk (`spec/rust/store.md`), and served as kept, ungzipped. Encoding ahead
  keeps whole frames rather than chunks for such a run. The stream document says `whole: true`.
- **The page reads such a run a whole frame at a time** (`state/stream-whole.ts`) when it is drawn packed
  (`floatlessFor`: past the points path's threshold, composed in the worker). Every tile is listed while a run
  plays, so nothing is gained by asking group by group. The worker copies a frame into the buffer it is lent
  (`stream-hold.ts`); the pyramid still places any frame at once and the gaps blocks still mark the cuts. The
  browser's store keeps none of it: such a run is read from a kernel near the page.
- **What is asked first**: the frame under the playhead and those its next step reads (`playback-buffer.ts`
  `mayMove`: one behind, two ahead), then a second ahead at the pace it plays, then the coarsest pyramid level and
  the gaps. The same order holds for chunks (`stream-plan.ts` `chunksWanted`): left out, the frame two ahead held a
  run of one frame a chunk still for good.
- **Only frames held whole are composed**, and the first a picture asks for: composed from the pyramid, a frame not
  yet here was composed again on arriving.
- **A frame is packed in its block's boxes** (`boxes/<block>/0`, `CVB1`, asked for once a block of 64 frames), as a
  chunk is, rather than its own: at 10.1 M sites the boxes are 287,000 tiles, 9.2 MB a frame sent again with every
  frame. A whole frame (`CVW2`) is then 60.7 MB, and the 64-frame loop 3.9 GB. Both are filed in the kernel's store
  under kinds named for their formats, so no store written before is refused for them.
- **The worker fetches whole frames and boxes itself** (`Composer.fetch`): the page's thread never holds their bytes,
  only their length and header. A page whose pieces come over a notebook's comm, which a worker cannot reach, fetches
  them itself.
- **Kernel packing caches belong to their stream.** A discarded stream releases its packing layout and block
  boxes. Equal-sized runs cannot reuse another run's layout or boxes, even if Python reuses an object ID.
  Each stream retains at most 32 MiB of whole-frame block boxes, dropping the least recently used first;
  a block larger than that is returned without being retained. Rebuilding an evicted block preserves its bytes.
- **What is held is bounded by the machine** (`wholeBound`): 256 MiB of frames on a machine reporting 8 GB of memory
  or less (`navigator.deviceMemory`, which every desktop Chrome caps at 8), and an eighth of what it reports above
  that. A loop that fits is held whole after its first pass and read from the kernel no more. The laptop's bound for
  such a run is lower than the 1 GiB it had: it holds a few frames ahead of the playhead and reads the rest from the
  kernel beside it.

## Open *(2026-10-23, when the work stopped)*

- The renderer at the laptop's bound holds the 2 GB gate at load, not while playing. The likeliest holders of the
  rest are the composed buffers lent to the position slots and staging (uncounted in `held`).

## Checks

- `tests/test_viewer_whole_cache.py`: independent equal-sized runs even with reused object IDs; packing arrays
  released with their stream; bounded, least-recently-used block boxes; identical bytes after eviction and rebuild.
  Checked with dense triclinic and disordered coordinates.
