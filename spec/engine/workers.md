# Engine: a feature's Python

## Demand

- Scientific work uses cavitas's own JSON-RPC 2.0 protocol over stdio. Requests have
  ids and several may be in flight. The host supplies the coordinates. A notebook
  calls the same function in process.
  *(user, 2026-11-08, engine specification request)*
- Built-in cavity search moves to this protocol, with progress and cancellation.
  *(user, 2026-11-08, engine specification request)*
- Arrays travel as `.npy` files, not Arrow: numpy is already needed, reads them in
  place, and the format is short to write from Rust.
  *(user, 2026-12-26, with the rest of the engine plan)*
- No MCP: cavitas does not depend on MCP, ship an MCP SDK or claim MCP
  compatibility. It learns MCP's stdio and cancellation rules, and this spec
  writes each rule out in full so it stands without MCP's document.
  *(user, 2026-11-08: "I dont want mcp, but we can learn the rule")*
- The protocol does not replace the public agent CLI.

Sources: [JSON-RPC 2.0](https://www.jsonrpc.org/specification),
[MCP stdio](https://modelcontextprotocol.io/specification/latest/basic/transports/stdio),
[the `.npy` format](https://numpy.org/doc/stable/reference/generated/numpy.lib.format.html)
and the [Language Server Protocol](https://microsoft.github.io/language-server-protocol/specifications/lsp/3.17/specification/#errorCodes),
whose code for a cancelled request is used here. The commands and the host-supplied
coordinates are project-specific.

## Behaviour

### A command

A feature's Python is a function with a decorator, called by name through
`api.compute` ([extensions](extensions.md)):

```python
from cavitas.feature import command


@command
def msd(run, job, sites):
    values = mean_squared_displacement(run.positions, run.cells, sites, job.progress)
    return {
        "arrays": {
            "msd": values,
        },
    }
```

| Given | What it is |
| --- | --- |
| `run.positions` | `(frames, sites, 3)` Cartesian Å, float64, read-only, sites in the file's order; a site a frame lacks is NaN |
| `run.cells` | `(frames, 3, 3)`, each frame's cell vectors as rows |
| `run.symbols` | Every site's element |
| `run.frames` | The numbers of the frames given, a `range` |
| `run.id`, `run.snapshot` | The run's identity; the number of this set of coordinates |
| `job.progress(done, total)` | Says how far it is, and stops the function here if it was cancelled |
| `job.check()`, `job.cancelled` | Stops it here if it was cancelled; whether it was |
| Everything else | The parameters the feature passed, by name |

It returns nothing, or a mapping of `values` (what JSON holds, finite numbers),
`arrays` (numpy arrays by name) and `layers` ([layer descriptions](layers.md), which
may hold numpy arrays). Another key is refused by name. An array reaches the page as
`Float32Array`, `Float64Array`, `Int32Array` or `Uint32Array`: narrower integers are
widened, 64-bit integers become `Int32Array` where they fit and `Float64Array` where
that is exact; anything else is refused by the array's name.

`@command(name=..., feature="org.example.msd")` names a command otherwise than its
function, and keeps it to one feature where two loaded ones share a name.

`job.progress` reports at most twenty times a second, and always the last. A
cancelled function is stopped by `Cancelled`, which `except Exception` does not
catch. **A function never opens the run's file**: the coordinates it is given are
those on screen, with molecules turned by hand where the hand put them and a changing
cell as its smoothing draws it.

### The worker

The app runs a feature's Python as one process, `python -m cavitas.feature_worker
MODULE`, which imports the module and offers the commands it declares. Each UTF-8 line
on its input and output is one JSON-RPC 2.0 message; JSON escapes newlines, so no
message spans lines. Output carries protocol only: the process keeps the
real output for itself before it imports anything, and what a feature prints, or a
process it starts prints, goes to the error stream. The host reads the error stream
all the time, and the last line on it says why a worker ended. A line of output that is no
message is written to the host's log and otherwise ignored.

| Message | From | Parameters | Answer |
| --- | --- | --- | --- |
| `initialize` | host | `protocol`: 1; `cavitas`: the host's version | `protocol`, `cavitas`, `commands`: the names offered |
| `run` | host | below | `values`, `arrays`, `layers` |
| `shutdown` | host | none | `null`, then the process ends |
| `progress` | worker, a notification | `id`, `done`, `total` | none |
| `cancel` | host, a notification | `id` | none; the request itself ends with "cancelled" |

`initialize` comes first and once. A protocol the worker does not speak is refused
naming the one asked for and the one it has. If the module has a function `warm`,
it is called once `initialize` is answered, beside the requests.

`run` carries:

| Parameter | What it is |
| --- | --- |
| `command`, `parameters` | The command and what the function is called with |
| `feature` | The feature that asks |
| `run` | The run's identity: its RunId, or the opened file's name for itself while the RunId is still being found |
| `snapshot` | A number the host gives each set of coordinates it writes: the same number, the same coordinates |
| `first`, `last` | The frames given, counted from zero, **both included** |
| `symbols` | The elements, each once |
| `folder` | The request's own folder, an absolute path |
| `positions`, `cells`, `species` | Names of files in it: `(frames, sites, 3)` and `(frames, 3, 3)` as `<f8`, and each site's place in `symbols` as `<u2` |

The answer's `arrays` maps each name to a file the worker wrote in the same folder.
In `layers`, an array stands as `{"$array": "<name>"}`, and `layerArrays` maps those names
to files the same way.

| Code | Meaning |
| --- | --- |
| -32700, -32600, -32601 | Not JSON; not a request (an id still in use included); no such method |
| -32602 | Unknown command, or parameters the function does not take |
| -32002 | `run` before `initialize` |
| -32000 | The function failed: the error's type and message; its traceback is on the error stream |
| -32800 | `cancelled` |

### Ids, order and ends

- **Ids** are numbers the host never uses twice. Answers are matched by id, never by
  order: every `run` has a thread of its own, so several are in flight and finish in any
  order, each with its own progress.
- **Every request ends once**, with a result or an error. Progress for one that has
  ended, or an answer to an unknown id, is dropped.
- **Cancelling races with answering**, and the first to happen counts. Once the worker
  has read `cancel` it answers `cancelled`, whatever the function returns; a
  `cancel` for a request that has been answered, or was never made, does nothing. A page that lets go of a
  request before it ended cancels it too: over a served route its two messages may arrive in either order. The host reports
  a cancelled request as cancelled even when a result crossed the message.
- **A cancelled request ends within a second.** A function stops where it next reports
  progress. One that has not stopped half a second after `cancel` is given up: its process
  takes no more requests and is ended as soon as no other request is waiting on it,
  and the next request starts a new one. No other request is touched.
- **`shutdown` and the end of input** both end the process at once. `shutdown` first
  answers what was in flight with `cancelled`.
- **A worker that dies** fails the requests it held, each by its own name with the last line it said, and no
  others. Nothing is tried again by itself; the next request starts a new worker.
- **Newer coordinates retire older ones.** The page numbers its coordinates anew
  whenever they change. A request for newer coordinates cancels the same viewer's
  requests for older ones, and an answer about older ones is dropped, never drawn.

### Folders

One folder a host process, in the system's temporary folder, holds one folder a request.
A request's folder is removed once its answer has been read, or once it has failed or been
cancelled. The host keeps a lock on a file in its own folder while it lives; at its start it
removes every folder whose lock nobody holds, which is what a crash left behind.

Two requests about the same coordinates share the files' bytes, not the folder: the last set written is
kept under a second name (a hard link) and stands in the next request's folder without being
written again. So following a run in steps writes it once.

### In a notebook and on a served page

The function runs in the Python that drew the page, on a thread of its own, with the same
`run` and `job`; an installed feature that brings wheels runs in its worker instead, from its own environment
(`cavitas/features/workers.py`). The page asks over the channel it already has
([notebook transport](../reach/notebook-transport.md)), with the route `compute`:

| Asked | Answered |
| --- | --- |
| `run`: `work` (the page's name for it), the command, its parameters, the frames and the changes made on screen | At once: that it started, or why not |
| `wait`: `work`, and the number of the last report seen | Held until there is a newer progress report or an end, for at most 20 s |
| `cancel`: `work` | At once |
| `release`: `work` | At once; its arrays are let go |

An end carries `values`, `layers` and where the arrays are: `.npy` bytes fetched as a
run's frames are, `frames/<token>/compute/<number>/0`, binary over the comm or the served
route. A notebook's cell that defines a command again replaces it. In process nothing can end a
function that never reports progress: its request is given up and the function runs on.

A function named with `command(view=True)` works on the view itself. It is given the `View` whose
page asks where another is given the run, and no coordinates are written for it. It is called only
where there is a view, before one of the same name that takes the run. `cavitas.feature.Refused`
says no in words the page shows as they stand.

### The cavity search

`cavitas.studio.app_search` offers the app's cavity commands. All of them are given the
whole run, and `frame` names the one the cavities on screen are found on.

| Command | Answers |
| --- | --- |
| `search` | The scene's cavity fields of that frame, and what each stage took |
| `follow` | Searches frames `start` to `end` (the end not included) and keeps them |
| `link` | The run's `cavityTrack`, over every frame, or over the first `end` of them from those kept |

- A session answers the same three on its view (`cavitas/studio/view_search.py`), with the whole scene in
  `document`: what a page then draws is the scene the notebook's view holds. `member` names one structure of a
  set, and `opening` a search nobody pressed for, which leaves room for one somebody did.
- The results are those of the same search on the same coordinates in a notebook. The coordinates come in
  Å, whose last bit is not the file's: names and centres do not hang on it (`rendering/cavities.md`, "A cavity widest at
  several points alike"), and a structure on its own gets back the fractions its file writes.
- They keep the run's one bond plan, and the search of every other frame starts as soon as
  `search` has answered.
- Cavities are found with every molecule where it is on screen, but in the cell as the file gives it: the page
  carries them into the smoothed cell itself, and changing the smoothing asks for no new search.
- What was searched is held by snapshot, so a worker that was replaced finds it again from the coordinates.
- The app names the search in its sentences ("the cavity search stopped: ..."), and says what to install where
  no Python has cavitas ([app](../desktop/app.md)).

Work outside the drawing loop costs it nothing: an idle worker adds no work to the
million-atom path. Progress shown on screen uses `aria-label`, never native `title`.

## Never

- Put logs or a readiness banner on the worker's output outside JSON-RPC.
- Match replies by line order, block the protocol reader during a search,
  or end unrelated work to cancel one request.
- Let a worker open the run's file and so lose what was changed on screen.
- Put coordinate arrays in line-delimited JSON.

## Status

Implemented for the app's cavity search, notebooks, served pages and installed features ([extensions](extensions.md)), whose worker
is started in the feature's own environment by the app and by a notebook alike.

## Where it lives

- The decorator, `Run`, `Job` and what a function may return: `cavitas/feature.py`; the process:
  `cavitas/feature_worker.py`; the page's questions in process: `cavitas/studio/feature_requests.py`.
- The app's host, which knows no command: `rust/cavitas-desktop/src/feature_host/`; which Python:
  `rust/cavitas-features/src/python.rs`; the coordinates as `.npy`: `rust/cavitas-desktop/src/run_files.rs`.
- The page: `web/src/feature/changes.ts` (what was changed on screen), `answer.ts` (`.npy` to typed arrays),
  `python-host.ts` (notebook and served page), `desktop/src/feature-host.ts` (the app).
- The cavity commands: `cavitas/studio/app_search.py`, on a view `cavitas/studio/view_search.py`, asked by
  `web/src/features/cavity/search.ts`; where a search can be stopped:
  `cavitas/cavity/engine/stopping.py`.

## Checks

- `tests/data/feature-protocol.json`: exchanges read by both sides, `tests/test_feature_worker.py` and
  `rust/cavitas-desktop/src/feature_host/tests.rs`.
- `tests/test_feature.py`: the decorator, what may be returned, progress and cancelling.
- `tests/test_feature_worker.py`: requests out of order, prints, malformed lines, cancelling, `shutdown`, the end of input.
- `cargo test -p cavitas-desktop`: ids, order, a stuck and a killed worker, folders, shared
  coordinates, old snapshots, against a scripted worker; with `-- --ignored` and `CAVITAS_PYTHON`, the real one.
- `tests/test_app_search.py`: the cavity commands against the same search in process, a turned molecule, a
  run, a changing cell, a cancelled search.
- `tests/test_feature_requests.py`, `web/scripts/feature-hosts.test.ts`: the notebook's side.
