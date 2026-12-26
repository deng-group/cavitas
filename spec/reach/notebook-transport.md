# Reach: a streamed run's pieces over the notebook widget's comm

## Demand

- A notebook on a remote kernel (VS Code Remote, JupyterLab through a proxy) plays a streamed MD run with no SSH port
  forward. *(lead's brief, 2026-10-21)*
- The pieces ride the Jupyter widget channel as binary buffers, never base64 or JSON, with request ids, stale
  requests cancelled as the playhead moves, and a window of bytes in flight at most. The page decodes the same bytes
  the served route sends. *(lead's brief, 2026-10-21)*
- Copy nglview's binary-buffer handling; keep backpressure to a simple in-flight byte window. Measure what happens
  while a cell runs and fall back to the served route then; no zmq side channel. *(coordinator, 2026-10-21)*

## Behaviour

- **Where a piece comes from.** A page shown in a notebook widget asks for every piece over the widget's comm. A
  served page, a linked window and a plain-HTML frame ask the served `/frames` route as before
  (`web/src/state/stream-fetch.ts` picks; `web/src/lib/comm-fetch.ts` is the comm half).
- **The bytes.** The kernel answers an ask with `stream_serving.answer`, the function the served route calls, so a
  piece is the served route's body byte for byte, gzip included. The page inflates it as the served route's is
  inflated, and a frame decodes as a served page decodes it: on three frames of the 1.1 M-site run both are within
  9e-5 A of the trajectory (see Status).
- **Messages**, all `{"cavitas": "pieces", ...}`:
  - page to kernel: `ask: [[id, "<token>/<kind>/<a>/<b>"], ...]`, `cancel: [id, ...]`, `ack: batch` (every batch up
    to that number). Asks and cancels gathered over 8 ms go as one message.
  - kernel to page: `batch, ids, status` and one binary buffer per id (empty when the status is not 200); `busy:
    true|false`.
  - The widget's front end forwards the page's messages with `model.send`, acknowledges the batches heard over 8 ms in one message, and
    posts the buffers into the frame as transferred `ArrayBuffer`s.
- **Order and cancelling.** Asks are answered in the order asked, in two lanes as the served route builds them:
  chunks and frames one after another, and pyramid and gaps blocks (seconds of work at a million sites) beside them,
  so a seek's frame never waits behind a pyramid block. A cancel removes an ask not yet built; one already built is
  sent and dropped by id on arrival. The stream's own cancelling (`stream.ts`, an `AbortSignal` per piece)
  becomes a cancel message.
- **Batches.** Pieces ride several to a comm message, up to 1 MiB; a batch goes once nothing more has been asked for
  4 ms. The stream asks for one piece as each arrives, and each comm message costs the kernel a turn of its
  interpreter lock. The
  Jupyter server also drops iopub messages beyond 1,000 a second (`iopub_msg_rate_limit`).
- **Window.** The kernel stops sending while 16 MiB it sent are unacknowledged. A batch's bytes stop counting after
  10 s without an acknowledgement, so a dropped message cannot stall the run.
- **A piece never answered** is given up after 60 s between cells, so a dropped message does not hold one of the
  stream's requests; the stream asks again when its plan next wants it.
- **A feature's Python** (`spec/engine/workers.md`) is asked over the same comm: its questions as `{"cavitas":
  "compute", "request": ...}`, each answered on a thread of its own as `compute-result`, and the arrays of its answer as
  pieces, `<token>/compute/<number>/0`, in the lane beside the frames. The same route carries what a page asks about its installed
  features (`op: "features"`, `spec/engine/extensions.md`): their list, a script, on and off, a tried version, Remove.
- **While a cell runs**:
  - JupyterLab 4.4 and later sends comm messages to a kernel subshell when the kernel offers subshells (ipykernel 7),
    and the subshell answers on its own thread while the cell runs. The comm then carries pieces through the cell.
  - Without subshells (`commsOverSubshells: "disabled"`, an older JupyterLab, ipykernel 6, a frontend that does not
    use them), a comm message waits for the cell to end. The kernel knows which case it is in by the thread the
    page's last message arrived on. In this case alone it tells the page `busy: true` as each cell starts and
    `busy: false` as it ends.
  - While `busy`, every piece is asked of the served route as well as the comm, and the first answer is taken. A
    piece the served route cannot reach stays asked of the comm, which answers once the cell ends.

## Never

- Base64 or JSON for piece bytes; a trait per piece.
- A side channel of our own beside the kernel's sockets (coordinator, 2026-10-21).
- Falling back to the served route when the comm carries the piece.

## Status

- 2026-10-22: met with ipykernel 7.3.0, JupyterLab 4.6.3, jupyter_server 2.20.0, anywidget and headless Chromium.
- Comm and served frames differ by at most 1.5e-4 A, and are bit-identical where both were drawn from the same
  kind of piece (frame 37): a frame drawn from its lone frame piece and one drawn from its chunk differ by one
  quantum, whatever carried them.
- The served fetcher (`stream-fetch.ts`) says once "This run's frames come from the kernel, which this page cannot
  reach" when it fails; in the no-subshell case during a cell that is said although the comm will answer after it.
- At each cell's end the widget's output is redrawn when the panel's picture has changed (`preview.py`), which
  replaces the frame and reloads the page in it. Not a
  transport matter; the gate holds the picture back while it measures.

## Where it lives

- `cavitas/studio/comm_pieces.py`: the kernel's half: `PieceCarrier`, `carry_pieces`, the cell hooks.
- `cavitas/studio/transport.py`: the widget's front end forwards asks, acknowledges batches, posts buffers to the
  frame; `WidgetTransport` makes the carrier.
- `web/src/lib/comm-fetch.ts`: the page's half. `web/src/state/stream-fetch.ts`: `pieceFetcher` picks the comm.
- nglview's message shape, MIT: `rust/THIRD-PARTY.md`.

## Checks

- `pytest tests/test_transport_pieces.py`: comm bytes equal the served route's for chunk, frame, pyramid and gaps
  pieces; a cancelled piece is never built; no more than the window is unacknowledged; small pieces share a message;
  `busy` only for a carrier whose messages wait for cells.
- `pytest tests/test_transport_notebook.py` (slow): a real JupyterLab and kernel, served route blocked; seeks become
  exact over the comm and decode to the trajectory; with subshells a comm ask is answered while a cell sleeps, and
  without them it waits for the cell and the served route is asked meanwhile.
- `python tests/test_transport_notebook.py <RUN_DIR> [PORT] [--comms-on-main]`: the M2 gate, one JSON line a
  measurement.
