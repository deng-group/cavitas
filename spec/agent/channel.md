# The agent channel

## Demand

- "we also serves for human agent communication on material structures" *(user, 2026-10-21)*.
- "we will pitch towards agentic pipeline for experiment validation (for human) and smart harness assist for agents
  for materials research" *(user, 2026-10-21)*.
- "can we make it command line, like existing cavitas and folio?" *(user, 2026-10-21)*.
- An agent drives the viewer. A human points at atoms, and the agent receives exactly those atoms. Checks return
  evidence the human can open.

## Behaviour

- Layer operation results may be asynchronous: the Workspace command waits for
  resource reads and validation before reporting atomic success. Existing
  synchronous operations keep their behavior. Python, CLI and app socket
  dispatchers await results when routing arbitrary methods.
  *(user, 2026-11-09, choice "1")*

- **One message set, three carriers** (the Mac app is the third, below).
  - Python calls on a `View`, for an agent running in the notebook's kernel.
  - `cavitas` verbs in a shell, for an agent outside it, modelled on folio's `viewing` and `watch`: `cavitas
    viewing`, `watch`, `set`, `select`, `annotate`, `covering`, `shot`, `check` and `signoff`.
  - Both reach the page through the channels that already exist (`web/src/lib/pythonChannel.ts`, the served route
    and the widget), with no second port. The app's Unix socket is a file the user's own processes open, not a
    port and not the display path (pictures still travel by the app's custom protocol).
- **Messages**, JSON with `id`, `method`, `params`, answered by `result` or `error`:
  - `view.open {source}` → `{view, run, frames, sites}`; `source` is a path or a `RunId`.
  - `view.state` → the camera, frame and settings, as the frame card gives them (`panel/frame-card.md`).
  - `view.set {options?, frame?, camera?, settings?}`; `options` is every typed View keyword (below).
  - `view.keywords` → every keyword `options` takes: name, kind, type, default, help.
  - `view.show {selections, mode: "highlight"|"isolate"|"frame"}`.
  - `view.annotate {arrows?, text?, atom_text?}`, the existing picture annotations.
  - `view.capture {size?}` → PNG bytes, exact (`figure/picture.md`).
  - `view.covering {target, margin?, margin_angstrom?}` → what stands in front of the target on the page's canvas
    (`figure/covering.md`).
  - `selection.get` → `{selections}`; the event `selection.changed {selections}` pushes the human's picks.
  - `checks.run {names?}` → `{findings: [{check, severity, message, evidence: [Selection]}]}`.
  - `signoff.record {view, decision, note}` → a provenance record (who, when, RunId, view state, findings seen).
- Every atom crosses as a `Selection` (`rust/columns.md`), never as a drawing index.
- A refusal names what was missing and the call that fixes it.

### One route for Python and agents, every setting on it (2026-11-04)

- *(user, 2026-11-04: "when I say agent native, I mean both via python and with agent they share the same command
  route, which allows all the settings possible, even for advanced feature such as accurate selection of atoms,
  border color, etc.")* and *("agent definitely have fast rendering and resposne and stuff")*
- `view.set {options}` takes every typed keyword `cavitas.View(...)` takes, by the same Python names and by no
  other (a browser key such as `stickRadius` is refused, naming `stick_radius`): every setting in the registry
  (`web/src/state/python-surface.ts`), the scene keywords (`cavity_overrides`, `poses`, `cavity_tolerance`, and
  `title`, which is View's own parameter) and the camera keywords (`web/src/lib/keywords.ts`). `options` is the
  canonical form; `settings` (browser keys) and `camera` stay accepted as the older spellings of the same
  messages, and `frame` moves the playhead.
- An agent's `view.set` is a hand: what it changes is remembered for the scene and travels by settings sync
  (`../split/settings-and-windows.md`) exactly as the same change made in the panel would. Each lands on
  the setter its panel control calls. Every keyword is checked before any is applied; a name or a value that does
  not fit is refused by name, never dropped. `view.keywords` lists them, with type, default and help.
- Python (`view.agent.set(stick_radius=0.2, …)`, `view.agent.keywords()`), the shell (`cavitas set --option
  KEY=VALUE`, `cavitas keywords`) and the app's own `cavitas` (below) send exactly these messages, and the page
  carries every one out with the one `carryOut` (`web/src/lib/agent.ts`), whichever carrier delivered it.
- Atoms are exact: a selection is `(run, frame, site, image)`, never a screen point.
- An answer comes back in the task that carried the command out, with no polling on the app's carrier; the
  end-to-end check measures a `view.set` and a `view.capture` round trip.

### Whether the app comes forward (2026-11-04)

- *(user, 2026-11-04: "agent control should have a param of if this notifies user, ie, the app pops or not pop, or
  not even display and run in background. as I am using the mac right now, u shall havethe app open but pls avoid
  pop")*
- Every agent request to the app may say how the app presents itself, as `present`:
  - `pop`: bring the window forward and give it focus, for when the agent wants the person's attention.
  - `quiet`: the window is open and drawn, but never takes focus or comes above the app the person is using. This is
    the default for an agent.
  - `hidden`: no window on screen; the scenes are still built, drawn and captured.
- `cavitas launch --present quiet|hidden|pop` starts the app without activating it, unless asked to pop. Any
  `cavitas` command takes `--present`, and `app.present {mode}` changes it for the running app.
- A person who opens the app themselves gets it as any app: forward and focused.

### The Mac app as a carrier (2026-11-03)

- **The agent is the third component**, with the message set as its own schema (`../library/components.md`).
  The schema is declared once, in `web/src/agent/protocol.ts`; the build writes `cavitas/agent/assets/protocol.json`,
  which Python and the Rust carrier read, and a test fails when one of them lacks a method.
- **The app speaks the same set without Python.** Each running app serves a Unix socket and writes a
  descriptor (socket path, secret, pid) to `$CAVITAS_AGENT_DIR` beside the interpreters' hub files, readable by
  the user alone. `cavitas viewing` lists the app's panes with the notebook's; the app also carries its own
  client, `cavitas` (`cavitas-app` until 2026-11-04), with the same verbs (`../desktop/cloud-link.md`, "One
  command"), so a shell with no Python drives it.
- **The app's own messages** address what only the app has:
  - `app.state` → windows, groups, tabs and panes, each pane's file, run, frame and camera.
  - `tab.open {path, group?, split?: "right"|"down"}` → `{pane}`; `tab.close {pane}`; `tab.focus {pane}`.
  - `group.split {pane, direction}`; `group.set {window?, distribution?: "leading"|"normalize", link?: {rotation,
    pan, zoom, playhead}}`.
  - `view.*` and `selection.*` take a `pane`; without one they act on the pane showing. `view.capture` takes a
    pane or the whole window.
  - `app.issue {title?, text?}` → the report on the app's Report issue card, `submitted: false`: an agent writes it, only the person submits it (`../desktop/app.md`, "Report an issue").
  - Events: `tab.changed`, `frame.changed`, `selection.changed`.
  - `checks.run` answers with a refusal naming `cavitas check PATH` until the checks run natively.
- **What an agent does is on screen.** A monochrome mark in the tab strip says an agent is connected and what it
  last did; Settings has an off switch. An agent never changes a saved setting it did not send.
- **The manual is built in.** A skill, `cavitas`, ships in the app: the workflow written by hand and every
  method listed from the schema. `cavitas manual` prints it; `cavitas skill install` puts it where Claude
  Code or other agents read skills, with `build-a-feature.md` and `feature-reference.md` from `docs/` beside it; Help → Agent Manual opens it in a tab. A test fails when a method is not in
  the manual.

## Never

- Screen-coordinate atom references.
- A channel that needs its own port forward.
- An agent action that changes the user's saved settings without a `view.set` the agent sent.
- An MCP server as the primary carrier (user preferred the CLI, like cavitas and folio).

## Status

Layer payload acceptance (user, 2026-11-09: "yes"): [the accepted schema](../engine/layers.md#payload-schema-review--accepted-2026-11-09)
defines the accepted `view.layers` method with the set/update/remove operation
envelope in `cavitas/studio/assets/layers-operation.schema.json`. The accepted
shell spelling is `cavitas layers set ID DESCRIPTION.json`, `cavitas layers
update ID PATCH.json` and `cavitas layers remove ID`. It addresses the selected
view through the existing carrier. Implemented (2026-11-09): the page carries a `view.layers` command through the
same binding as Python and the viewer handle (structural validation, then the run-dependent binding checks), answers
once the layer is bound, and refuses with the field path and what was expected; a refused operation leaves the
previous layer in place.

- 2026-10-21: built on the served page and the linked window (*from code*):
  - The page asks its own `agent` question (`View.agent_request` hands it to `View.agent`; in a notebook a custom
    comm message answered on a thread of its own): a
    `hello`, then held `poll`s for commands, a `reply` to each, and `event`s for `selection.changed` and
    `frame.changed`. A command goes to every page of the view that polls within 10 s; the first reply answers.
  - A shell finds the views through the interpreter's link hub: the first page to say hello mounts one more session
    on it, and its address and a secret go in `$CAVITAS_AGENT_DIR` (default `~/.cache/cavitas/agent`), one file per
    interpreter, readable by the user alone.
  - `view.open` is `cavitas show PATH`, which already serves a view.
- Not yet:
  - The notebook widget is rung with its `pull` and asked on its own thread, so a shell reaches it only while no
    cell runs; a call from inside a running cell is queued (`set`, `show`, `annotate`) or refused (`state`,
    `shot`, `signoff`). Not yet driven in a browser test.
  - `isolate` is refused: the page has no way to hide the atoms outside a selection.
  - A split page's panes do not join the channel, so a `view.show` does not yet reach linked panes. In the app,
    every pane joins by its `pane` id (above).
  - A dedicated `agent` question in `viewer/transport.py`, `present.py` and `session.py` would replace the ride on
    `item`, and let a notebook frame be held open rather than rung.

- 2026-11-04: the Mac app as a carrier works end to end.
  - These are held by `tests/test_agent_app_socket.py` and the `rust/cavitas-agent` tests:
    - the socket and its descriptor
    - `cavitas` and its manual
    - Python's verbs reaching the app's panes
  - Not yet: selections waiting for the RunId (`../desktop/launch.md`). The RunId is still hashed before the file opens.

## Where it lives

App carrier: `rust/cavitas-agent/` (socket, descriptor, `cavitas`), `skill/SKILL.md`.

`cavitas/identity.py` (RunId, Selection and Refused, the core's since 2026-11-03); `cavitas/agent/` ( `channel.py` the message set and page traffic, `messages.py`
capture, checks and sign-off, `hub.py` the session a shell reaches, `cli.py` the verbs); `web/src/lib/agent.ts`;
`View.agent` and `View.agent_request` in `cavitas/studio/web.py`; `signoffs` in `cavitas/config.py`.

## Checks

- Round trips on the ALF case and a MOF case: open, show, the human's pick coming back, capture, checks, sign-off
  (`tests/test_agent_round_trip.py`, headless Chromium, through the verbs' own client).
- The message set, the page traffic, the hub's secret, `watch` and `signoff` without a browser
  (`tests/test_agent_channel.py`); RunId and Selection (`tests/test_agent_identity.py`); the page half
  (`web/scripts/agent.test.ts`).
- Linked split panes: a `view.show` reaches every linked pane. Not built.
