# Engine: scientific workers

## Demand

- Scientific work uses cavitas's own JSON-RPC 2.0 protocol over stdio. Requests have
  ids and several may be in flight. The host supplies coordinates through
  Arrow IPC. A notebook calls the same worker function in process.
  *(user, 2026-11-08, engine specification request)*
- Built-in cavity search moves to this protocol, with progress and cancellation.
  *(user, 2026-11-08, engine specification request)*

Sources: [JSON-RPC 2.0](https://www.jsonrpc.org/specification),
[MCP stdio](https://modelcontextprotocol.io/specification/latest/basic/transports/stdio)
and [Arrow IPC](https://arrow.apache.org/docs/format/Columnar.html#serialization-and-interprocess-communication-ipc).
The commands and host-supplied coordinate contract are project-specific.
- No MCP: cavitas does not depend on MCP, ship an MCP SDK or claim MCP
  compatibility. It learns MCP's stdio and cancellation rules, and this spec
  writes each rule out in full so it stands without MCP's document.
  *(user, 2026-11-08: "I dont want mcp, but we can learn the rule")*
- The protocol does not replace the public agent CLI.

## Behaviour

### Framing and requests

The desktop host launches a worker with piped stdin, stdout and stderr.
Each UTF-8 line contains one JSON-RPC message. JSON strings escape newlines;
messages do not span lines. stdout contains protocol only. Logs go to stderr.
Closing stdin ends the worker. The host drains stderr without confusing a log
line with a failed request.

Requests use `jsonrpc: "2.0"`, a method, parameters and an id. Responses echo
the exact id and contain either `result` or `error`. Notifications have no id
and receive no response. Outstanding request ids are unique for the connection.
The host correlates by id, not by response order. Multiple `run` requests may
be outstanding, with interleaved progress and out-of-order results.

| Method | Direction and meaning |
| --- | --- |
| `initialize` | Host request; exchange worker protocol version and capabilities before running work |
| `run` | Host request; command, parameters, run identity, frame range and input resources |
| `shutdown` | Host request; end the worker lifecycle |
| `notifications/progress` | Worker notification; progress belonging to an outstanding request |
| `notifications/cancelled` | Host notification; cancel the named outstanding request |

`initialize` negotiates the worker protocol. It is separate from the layer
`engineApi` version. Unsupported protocol/capability errors name the requested
and supported values. A normal request receives one terminal result or error;
cancellation follows the cancellation lifecycle written in this spec rather than acting
as a second result.

Progress identifies its request through a correlated token.
Cancelling uses the request id. Cancelling one request must not cancel another
request sharing the process. Built-in cavity search stops within one second
of cancellation. Late messages must never attach results to a reused id or
replace newer layer data.

### Coordinates and resources

Workers do not open run files. For each `run`, the host creates a separate
temporary folder and writes the requested frames' positions and cells to
Arrow IPC. These are the coordinates after the transforms on screen, including
poses and the drawn cell. They retain site order. Positions are Cartesian Å;
cells define the matching frame's periodic geometry.

The request names the Arrow file, RunId and requested frame range. RunId remains
the identity of the source bytes, even when displayed coordinates have changed.
The request must also distinguish coordinate snapshots so a result computed
before a pose change cannot masquerade as the current result.

Results use the same transport: JSON describes the result and its public
[layers](layers.md), and names Arrow files for large arrays. Request folders
are disjoint, so concurrent commands cannot overwrite each other's inputs.
The host retains files until their consumers have finished and releases them
on completion, cancellation or worker failure according to the agreed lifetime.
Cleanup must not race an Arrow mapping still in use.

This contract covers a local run, notebook arrays, a hosted run and hand-turned
poses. Scientific functions receive supplied data, not a path they reopen.

### Notebook and Cavity

A notebook invokes the same scientific worker function in process. It supplies
the same coordinate snapshot and gets the same results and layer data. It does
not spawn the desktop worker merely to wrap a Python call in stdio.

Cavity is the first built-in consumer. Its search and follow operations move
off the existing ad hoc request loop. Results must match the same search on
the same supplied coordinates and parameters. Testing posed coordinates must
compare with a direct search on those coordinates, not on the original file.
Progress and cancellation become real protocol events.

Scientific work is outside the drawing loop. An idle worker adds no work to
the million-atom path. Progress UI uses `aria-label`, never native `title`.

## Never

- Put logs or a readiness banner on stdout outside JSON-RPC.
- Match replies by line order, block the protocol reader during a search,
  or kill unrelated in-flight work to implement request cancellation.
- Let a worker reopen the source run and silently lose displayed transforms.
- Put large coordinate arrays in line-delimited JSON or delete mapped files
  before their consumers release them.

## Status

Accepted contract; the generic host and Arrow worker schema are not implemented in this step.
The current cavity host really has no request ids, protocol cancellation or
progress. `RESIDENT` is mutex-guarded, and `Resident.ask` writes one JSON line
and reads one answer while holding that path. The child prints `{"ready":true}`
at startup. Its fallback starts another process. Requests carry a source path,
so the child currently reads the run itself.

The notebook has existing parallel search helpers. Those are not already the
generic in-process interface described above.

Before acceptance, freeze the worker protocol version, initialize capabilities,
Arrow field names/types and frame-range endpoints, progress token fields,
cancellation/shutdown races and terminal behaviour, snapshot identity and
resource-release ownership, written in this spec. The five method names alone do not specify these payloads or lifetimes.

## Where it lives

- Existing desktop host: `rust/cavitas-desktop/src/cavity_search.rs`.
- Existing child and resident loop: `cavitas/studio/app_search.py`.
- Existing parallel frame search and tracking helpers:
  `cavitas/studio/cavity_track.py` and `cavitas/studio/frame_pool.py`.
- Scene coordinates: `cavitas/studio/structures.py`; native desktop frames:
  `rust/cavitas-desktop/src/smooth_frames.rs`.
- Target: reusable desktop worker host, Python worker entry point and notebook
  adapter. Their module filenames are not fixed by this draft.

## Checks

- Required: initialize/run/shutdown; escaped Unicode/newlines; invalid method
  and malformed request errors; stdout contamination is detected.
- Required: several in-flight requests return out of order, with independently
  correlated progress, cancellation and errors. Worker exit fails affected
  requests without installing partial layer results.
- Required: cancelling cavity search halfway stops within one second; another
  request remains valid. EOF ends the child and cleanup releases temp files.
- Required: local, notebook, hosted and posed inputs preserve site order and
  changing cells. Notebook and subprocess functions return identical results.
- Existing regression targets: `tests/test_component_boundaries.py`,
  `tests/test_cavity_tracking.py` and the cavity-search checks listed in
  [cavity search](../rust/cavity-search.md). Protocol fixtures are still to add.
