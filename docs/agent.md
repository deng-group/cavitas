# The agent channel

An agent in a shell reads what the human has open in cavitas, shows them atoms, and hears the atoms they click. The
human opens a view as usual — `cavitas show PATH`, or `view.serve()` / a linked window from a notebook — and the
agent runs these verbs on the same machine:

```bash
cavitas viewing                     # every open view: id, title, RunId, frame, camera, selection, frame card
cavitas watch --once                # blocks; one JSON line per human pick or frame change
cavitas set --frame 0 --camera-angles 30 -20 0 --camera-zoom 1.3 --settings '{"stickRadius": 0.2}'
cavitas select 3 5+1,0,0 --mode frame          # pick site 3, and site 5 one cell along a, for the human
cavitas annotate --atom-text '{"sites": [0]}'  # arrows=, text=, atom_text= as JSON; the text shows live at once
cavitas covering --target '[0, 1]' --margin 2  # what stands in front of sites 0 and 1 on the human's canvas
cavitas shot --size 800x600 -o view.png        # exact picture of the view as the page holds it
cavitas check                       # cavitas.checks findings, with Selection evidence
cavitas signoff --decision accept --note 'pose 3 is sound'   # one JSON record; prints its path
```

Every typed keyword `cavitas.View(...)` takes is on the same route, by the same name, from Python and from the shell:

```bash
cavitas keywords                                   # every keyword: kind, type, default, help
cavitas set --option stick_radius=0.2 --option camera_view=z \
            --option 'cavity_overrides={"A": {"color": "#c33333", "opacity": 0.4}}'
```

```python
view.agent.set(stick_radius=0.2, camera_view="z", cavity_overrides={"A": {"color": "#c33333"}})
view.agent.keywords()        # the same list
```

The page checks every keyword before applying any, and refuses a name or value it does not take by name
(`no keyword is called border_colour`), so nothing is silently dropped.

Every verb takes `--view ID` (an id from `cavitas viewing`, a prefix of one, or the view's title; `--pane` is the
same flag); with one view open it may be left out, and when every view open is the app's it acts on the pane the app
is showing. Every verb also takes `--app PID`, when more than one app runs, and `--present pop|quiet|hidden`, before or
after the verb. `--help` on a verb says everything it takes, and [Every verb](#every-verb) below defines each one. A refusal says what was missing and the command that
supplies it, on stderr, and exits 2.

## One command, on every machine

`cavitas` is the command wherever cavitas is: the Python package's entry point, or, on a Mac with no Python, the
app's own client (inside the app bundle; Help → Install Command Line Tool puts it on the PATH). Both answer the same
verbs with the same requests and the same output, which `tests/test_one_command.py` checks verb by verb; the old
`cavitas-app` is gone. Besides the verbs on a view above (and `selection`, what the human picked, and `call METHOD
[JSON]`, any message by name), both drive the app itself:

```bash
cavitas launch                          # start the app quiet: drawn, never in front of what you are using
cavitas apps                            # [{"pid": 4242, "title": "cavitas"}]
cavitas open md.extxyz --split right    # {"pane": "p1"}
cavitas group --frames normalize rotation=on zoom=off   # how the split showing spreads frames, and what it links
cavitas focus p1                        # show a tab; close, window (a window of its own) and split take a pane too
cavitas windows                         # every window of the app
cavitas state                           # viewing --json: every view, and each app's windows, groups and tabs
cavitas shot --window window.png        # the app's whole window
cavitas measure --view p1               # how fast a pane draws while it turns; graphics names what draws
cavitas skill install                   # the agent manual as the skill `cavitas`; manual prints it
```

Only the Python package has `cavitas PATH ...`, `show`, `batch`, `export`, `describe`, `tolerance`, `trace`,
`static`, `device` and `check PATH`; the app's client refuses them, naming `pip install cavitas`. `cavitas sessions`
and `cavitas link` are kept for the cloud link (`spec/desktop/cloud-link.md`) and answer that they are not built yet.
[Every verb](#every-verb) below defines each verb and its flags; [The page handle](#the-page-handle) defines `window.cavitas`, which drives a page from a browser script.

## Atoms are selections

Every atom crosses as `{"run": RunId, "frame": F, "site": S, "image": [i, j, k]}`: the site's index in the file's
own order, on frame `F`, in the periodic copy `i, j, k` lattice vectors from the home cell. `RunId` is the SHA-256
of the bytes the view was read from, so the same file under two names is one run. On the command line a selection
is `SITE[@FRAME][+i,j,k]`, such as `12`, `12@3` or `12@3+1,0,0`.

`cavitas watch` prints, for a click on site 0 of the ALF cell:

```json
{"seq": 4, "event": "selection.changed", "view": "cavitas-7c6b585df45bf244", "frame": 0, "at": "2026-10-21T21:19:10+0800", "selections": [{"run": "39728681ca780123762ed65ab9066930d59d3a45d537efb20dda4b5545ce5d3f", "frame": 0, "site": 0, "image": [0, 0, 0]}]}
```

## The same set from Python

`view.agent` carries the same messages for an agent running in the kernel: `state()`, `set(frame=, camera=,
settings=, options=, **keywords)`, `keywords()`, `show(selections, mode=)`, `annotate(arrows=, text=, atom_text=)`,
`covering(target, margin=, margin_angstrom=)`, `selection()`, `capture(size=)`, `checks(names=)`, `signoff(decision,
note=, out=)`, `layers(operation, id, description=, patch=)` and `call(method, params)`. A notebook frame answers only
when no cell is running, so inside a running cell `set`, `show` and `annotate` are queued and `state`, `covering`,
`capture` and `signoff` are refused; run those from a shell. What `covering` returns, and `cavitas.covering`, which
works the same out without a browser, are in [covering.md](covering.md). Each method's parameters, return value and
refusals are under [`agent.ViewAgent`](reference.md#agentviewagent) in the reference.

## Where things go

- Each cavitas interpreter with an open page writes where it listens to `$CAVITAS_AGENT_DIR` (default
  `~/.cache/cavitas/agent`), one file readable by you alone, with a secret every request carries. No new port: the
  channel is mounted on the interpreter's linked-window port.
- `signoff` writes to `--out`, else `$CAVITAS_SIGNOFFS`, else `cavitas.json`'s `"signoffs"`, else
  `./cavitas-signoffs` in the session's working directory.
- A view open on another host is refused with the `ssh HOST cavitas viewing` that reaches it.
- A session that does not answer (a notebook kernel that stopped) does not stop the others being listed: `cavitas viewing` names it as unreachable, and `cavitas state` lists it under `unreachable`.

The app's `cavitas measure --gesture rotate --frames 240 --density 2` (or
`--gesture pan`) also returns `phases_ms` and `work`: planning, depth, list and
render submission times; plan reuse and site/brick/list work counts; GL upload
call counts/time. Phase intervals nest, so do not sum them. `suppliedBytes` counts
the sizes of JavaScript views passed to upload calls, not actual GPU transfers.
The command removes its profiling hooks afterwards. These diagnostics help
attribute a slow close view on the machine where it occurs.

## Every verb

Each verb below with its usage line, what it does, and every argument it takes. The verbs on a view and on the app
are answered alike by the Python package's `cavitas` and the app's own client; the last group needs the Python package.
Besides its own arguments, every verb on a view takes:

| Flag | What it does |
| --- | --- |
| `--view ID`, `--pane ID` | The view: an id from `cavitas viewing`, a prefix of one, or its title. Default: the only open view, or the pane the app is showing when every view is the app's |
| `--app PID` | The cavitas app to ask, when more than one runs (`cavitas apps` lists them) |
| `--present pop\|quiet\|hidden` | How the app presents itself for this command: `pop` brings it forward, `quiet` (an agent's default) never does, `hidden` keeps it off screen. Without it the app stays as it is |

The verbs on the app take `--app` and `--present` too, and `--app` and `--present` may come before the verb. A
command prints one line of JSON on stdout (`viewing` and `keywords` print text unless `--json`); a refusal is two
lines on stderr, `cavitas VERB: what was missing` and `  fix: the command that supplies it`, and exit 2; `watch
--timeout` reached exits 4. `tests/test_docs_coverage.py` fails when a verb or flag has no entry here.

### On a view: a notebook's, a served page's, or a pane of the app

#### `cavitas viewing`

```text
cavitas viewing [--view VIEW] [--app PID] [--present {pop,quiet,hidden}] [--json]
```

The views open on this machine and what each shows.

Every view a cavitas session on this machine has open: its id, title, RunId, frame count and sites, and, from its page, the frame on screen, the camera, the settings that differ from the defaults, the human's selection and the frame card; and each cavitas app's windows, groups and tabs (`state` is `viewing --json`).

Selection JSON is {"run": RunId, "frame": F, "site": S, "image": [i, j, k]}. Exit 0 whether or not anything is open.

| Argument | What it does |
| --- | --- |
| `--json` | One JSON object {views: [...]} instead of text |

#### `cavitas watch`

```text
cavitas watch [--view VIEW] [--app PID] [--present {pop,quiet,hidden}] [--once] [--timeout TIMEOUT]
```

Print the human's picks and frame changes as they happen.

Blocks, printing one JSON line per event: {seq, event, view, frame, at} and, for event "selection.changed", the human's picks as `selections` (Selection JSON is {"run": RunId, "frame": F, "site": S, "image": [i, j, k]}.) "frame.changed" is a move to another frame. Ends on Ctrl-C (exit 0), after the first event with --once, or at --timeout (exit 4).

| Argument | What it does |
| --- | --- |
| `--once` | Exit after the first event |
| `--timeout TIMEOUT` | Seconds to wait before giving up (exit 4) |

#### `cavitas set`

```text
cavitas set [--view VIEW] [--app PID] [--present {pop,quiet,hidden}] [--frame FRAME]
            [--camera-angles X Y Z] [--camera-offset X Y Z] [--camera-zoom CAMERA_ZOOM]
            [--settings SETTINGS] [--option KEYWORD=VALUE]
            [KEYWORD=VALUE ...]
```

Move the frame, the camera or settings of a view.

Moves the playhead, the camera, or panel settings on every page of the view, as a hand would. The camera values are those the frame card's `view` line writes.

```bash
cavitas set --frame 12 --camera-angles 30 -20 0 --settings '{"stickRadius": 0.2}'
```

| Argument | What it does |
| --- | --- |
| `--frame FRAME` | The 0-based frame to stand on |
| `--camera-angles X Y Z` | Degrees |
| `--camera-offset X Y Z` | Angstroms |
| `--camera-zoom CAMERA_ZOOM` | 1 is the opening framing |
| `--settings SETTINGS` | A JSON object of panel settings (camelCase keys, as settings.schema.json names them) |
| `--option KEYWORD=VALUE` | One of View's typed keywords, as Python names it; VALUE is JSON, or else a string (repeat it; `cavitas keywords` lists them all) |
| `KEYWORD=VALUE` | The same as --option, without the flag; repeatable |

#### `cavitas keywords`

```text
cavitas keywords [--view VIEW] [--app PID] [--present {pop,quiet,hidden}] [--json]
```

List every keyword `cavitas set --option` takes.

Every typed View keyword the page takes, with its kind, type, default and help: the same names `cavitas.View(...)` and `view.agent.set(...)` take.

| Argument | What it does |
| --- | --- |
| `--json` | The full records rather than one line each |

#### `cavitas select`

```text
cavitas select [--view VIEW] [--app PID] [--present {pop,quiet,hidden}]
               [--mode {highlight,isolate,frame}]
               [SITE[@FRAME][+i,j,k] ...]
```

Pick atoms on the human's screen.

Shows the given atoms to the human as the Selection tab's picks, replacing theirs. A selection is SITE[@FRAME][+i,j,k]: SITE the 0-based index of the atom in the file's own order, FRAME the 0-based frame (default: the frame on screen), and i,j,k the lattice translation of the periodic copy (default: 0,0,0, the home cell). Examples: 12, 12@3, 12@3+1,0,0, 7+0,-1,0.

--mode highlight picks them; frame also moves the playhead to their frame; isolate is refused (the page cannot hide the other atoms yet).

```bash
cavitas select 12 40@3+1,0,0 --mode frame
```

| Argument | What it does |
| --- | --- |
| `SITE[@FRAME][+i,j,k]` | Atoms to pick (none clears); repeatable |
| `--mode MODE` | `highlight` (default) picks them; `frame` also moves the playhead to their frame; `isolate` is refused until the page can hide the other atoms |

#### `cavitas selection`

```text
cavitas selection [--view VIEW] [--app PID] [--present {pop,quiet,hidden}]
```

What the human has picked in a view.

The atoms picked in the view, as {selections: [Selection]}. Selection JSON is {"run": RunId, "frame": F, "site": S, "image": [i, j, k]}.

#### `cavitas annotate`

```text
cavitas annotate [--view VIEW] [--app PID] [--present {pop,quiet,hidden}] [--arrows ARROWS]
                 [--text TEXT] [--atom-text ATOM_TEXT]
```

Lay arrows, text or atom text over every picture of a view.

The picture annotations cavitas.View and cavitas.stills take, each as JSON in the same vocabulary: --arrows as arrows=, --text as text=, --atom-text as atom_text=. They are drawn on every picture of the view from now on, `cavitas shot` included.

```bash
cavitas annotate --atom-text '{"sites": [12, 40]}' --text '[{"text": "CO2", "sites": [104, 105, 106]}]'
```

| Argument | What it does |
| --- | --- |
| `--arrows ARROWS` | JSON, as the Python keyword takes it |
| `--text TEXT` | JSON, as the Python keyword takes it |
| `--atom-text ATOM_TEXT` | JSON, as the Python keyword takes it |

#### `cavitas covering`

```text
cavitas covering [--view VIEW] [--app PID] [--present {pop,quiet,hidden}] --target TARGET
                 [--margin MARGIN] [--margin-angstrom MARGIN_ANGSTROM]
```

List what stands in front of atoms, a part, shapes or a cavity in a view.

Asks the view's page what is nearer the camera than the target where it overlaps the target's footprint on the canvas, for the camera the page holds now (spec/figure/covering.md). Prints JSON: covering (one record a covering atom, bond, shape or cavity marker, with pixels, fraction, front_pixels and in_front), sites (the covering atoms' sites), target, camera, size.

A target is a site index, {"site": i, "image": [a, b, c]}, {"sites": [...]}, {"part": NAME}, {"shape": INDEX | LABEL | "all"}, {"cavity": LABEL}, or a list of these.

```bash
cavitas covering --target '[240, 241, 242, {"shape": "all"}]' --margin 2
```

| Argument | What it does |
| --- | --- |
| `--target TARGET` | JSON: the target, as above; required |
| `--margin MARGIN` | CSS pixels the target's footprint is grown by |
| `--margin-angstrom MARGIN_ANGSTROM` | Å the target's footprint is grown by |

#### `cavitas shot`

```text
cavitas shot [--view VIEW] [--app PID] [--present {pop,quiet,hidden}] [--size SIZE] [-o OUTPUT]
             [--window]
             [OUT.png]
```

An exact picture of a view as the human sees it.

Draws the view at the frame, camera, settings, selection and annotations its page holds, through the exact still path (cavitas.stills), and writes a PNG.

```bash
cavitas shot --size 1600x1200 -o view.png
```

| Argument | What it does |
| --- | --- |
| `--size SIZE` | WIDTHxHEIGHT in CSS pixels (1200x900; the app's pane as it stands) |
| `-o`, `--output OUTPUT` | The PNG to write |
| `OUT.png` | The same as -o |
| `--window` | The app's whole window, every pane as it shows them |

#### `cavitas check`

```text
cavitas check [--app PID] [--present {pop,quiet,hidden}] [--view VIEW] [--names NAMES [NAMES ...]]
              [path]
```

Run cavitas.checks on a view or a file.

Findings as JSON: {findings: [{check, severity, message, evidence: [Selection]}]}. Selection JSON is {"run": RunId, "frame": F, "site": S, "image": [i, j, k]}.

| Argument | What it does |
| --- | --- |
| `PATH` | A structure or trajectory file instead of a view |
| `--names NAMES` | Only these checks |

#### `cavitas signoff`

```text
cavitas signoff [--view VIEW] [--app PID] [--present {pop,quiet,hidden}] --decision DECISION
                [--note NOTE] [--out OUT]
```

Record a decision about a view, as JSON.

Writes one JSON record: who, when, host, the decision and note, the RunId and source file, the view as `cavitas viewing` reads it, and the findings the last `cavitas check` returned. Written to --out, else to the config's `signoffs` directory ($CAVITAS_SIGNOFFS, or cavitas.json's "signoffs", default ./cavitas-signoffs in the session's working directory). Prints the path.

```bash
cavitas signoff --decision accept --note 'pose 3 is sound'
```

| Argument | What it does |
| --- | --- |
| `--decision DECISION` | What was decided, e.g. accept or reject; required |
| `--note NOTE` | Why |
| `--out OUT` | The JSON file to write |

#### `cavitas layers`

```text
cavitas layers [--view VIEW] [--app PID] [--present {pop,quiet,hidden}]
               {set,update,remove} id [payload]
```

Set, update or remove an engine layer.

The same accepted layer description as View(layers=...) and handle.layers.

| Argument | What it does |
| --- | --- |
| `OPERATION` | `set`, `update` or `remove` |
| `ID` | The layer's id |
| `PAYLOAD` | A JSON file: the layer's description for `set`, the patch for `update`; none for `remove` |

#### `cavitas call`

```text
cavitas call [--view VIEW] [--app PID] [--present {pop,quiet,hidden}] method [params]
```

Send any message by name.

One message of spec/agent/channel.md, by name, with its params as JSON. A view.*, selection.*, checks.* or signoff.* message goes to a view (--view); any other goes to the app (--app).

```bash
cavitas call group.set '{"distribution": "normalize"}'
```

| Argument | What it does |
| --- | --- |
| `METHOD` | The message, such as view.state or app.windows |
| `PARAMS` | Its params as a JSON object ({}) |

#### `cavitas state`

```text
cavitas state [--app PID] [--present {pop,quiet,hidden}] [--view VIEW]
```

The same as `viewing --json`.

The alias of `cavitas viewing --json`: every view, and each app's windows, groups and tabs.

### On the app

#### `cavitas launch`

```text
cavitas launch [--app PID] [--present {pop,quiet,hidden}]
```

Start the cavitas app, quiet unless --present says otherwise.

Starts the app without bringing it forward (--present quiet, an agent's default), off screen (hidden), or forward with focus (pop). An app already running is only told how to present itself.

#### `cavitas apps`

```text
cavitas apps [--app PID] [--present {pop,quiet,hidden}]
```

The cavitas apps running on this machine.

Each app's pid and title, as JSON.

#### `cavitas present`

```text
cavitas present [--app PID] [--present {pop,quiet,hidden}] {pop,quiet,hidden}
```

How the running app presents itself.

pop, quiet or hidden, for the running app.

| Argument | What it does |
| --- | --- |
| `MODE` | `pop` brings the app forward with focus, `quiet` never does, `hidden` keeps it off screen |

#### `cavitas open`

```text
cavitas open [--app PID] [--present {pop,quiet,hidden}] [--split {right,down}] [--group GROUP]
             [--topology TOPOLOGY]
             path
```

Open a file in a tab of the app.

A tab of its own after the one showing, or into the split showing with --split.

```bash
cavitas open md.extxyz --split right
```

| Argument | What it does |
| --- | --- |
| `PATH` | Any file the app reads, or the address a notebook serves a view at (`View.open_link()`) |
| `--split SPLIT` | Open it into the split showing, `right` or `down` of the focused tab |
| `--group GROUP` | The split to open it into |
| `--topology TOPOLOGY` | The topology an XTC needs |

#### `cavitas close`

```text
cavitas close [--app PID] [--present {pop,quiet,hidden}] P
```

Close a tab: P is a pane id from `cavitas viewing`.

| Argument | What it does |
| --- | --- |
| `P` | A pane id from `cavitas viewing` |

#### `cavitas focus`

```text
cavitas focus [--app PID] [--present {pop,quiet,hidden}] P
```

Show a tab: P is a pane id from `cavitas viewing`.

| Argument | What it does |
| --- | --- |
| `P` | A pane id from `cavitas viewing` |

#### `cavitas window`

```text
cavitas window [--app PID] [--present {pop,quiet,hidden}] P
```

Move a tab to a window of its own: P is a pane id from `cavitas viewing`.

| Argument | What it does |
| --- | --- |
| `P` | A pane id from `cavitas viewing` |

#### `cavitas windows`

```text
cavitas windows [--app PID] [--present {pop,quiet,hidden}]
```

Every window of the app.

Each window: shown, focused, which one an agent drives, its files.

#### `cavitas split`

```text
cavitas split [--app PID] [--present {pop,quiet,hidden}] P {right,down}
```

A copy of a pane beside it, in its split.

```bash
cavitas split p2 right
```

| Argument | What it does |
| --- | --- |
| `P` | A pane id from `cavitas viewing` |
| `DIRECTION` | `right` or `down` of it |

#### `cavitas group`

```text
cavitas group [--app PID] [--present {pop,quiet,hidden}] [--frames {leading,normalize}]
              [KEY=on|off ...]
```

How the split showing spreads frames, and what its panes share.

--frames leading stands frame i of every pane at playhead position i; normalize spreads every run over the whole rail. KEY=on|off links rotation, pan, zoom and the playhead.

```bash
cavitas group --frames normalize rotation=on zoom=off
```

| Argument | What it does |
| --- | --- |
| `--frames FRAMES` | `leading` stands frame i of every pane at playhead position i; `normalize` spreads every run over the whole rail |
| `KEY=on&#124;off` | `rotation`, `pan`, `zoom` or `playhead`, each `=on` or `=off`; repeatable |

#### `cavitas graphics`

```text
cavitas graphics [--app PID] [--present {pop,quiet,hidden}]
```

What draws in the app.

The backend drawing (WebGPU or WebGL) and its adapter.

#### `cavitas issue`

```text
cavitas issue [--app PID] [--present {pop,quiet,hidden}] [--title TITLE] [--text TEXT]
```

Show the person an issue to report.

Puts a report on the app's Report issue card: the app's last error, or your own `--title` and `--text`. The issue is public and only the person can submit it.

```bash
cavitas issue --title 'A pane turns grey' --text 'Steps: ...'
```

| Argument | What it does |
| --- | --- |
| `--title TITLE` | The issue's title |
| `--text TEXT` | What was done, what happened and what was expected; the app adds its version and the system's, and takes out paths and the user's name |

#### `cavitas measure`

```text
cavitas measure [--view VIEW] [--app PID] [--present {pop,quiet,hidden}] [--frames FRAMES]
                [--density DENSITY] [--gesture {rotate,pan,open}] [--cancel-after CANCEL_AFTER]
                [--task-probe]
                [path]
```

How fast a pane draws while it turns.

p50/p95 ms and fps, submission and GPU wait apart; --gesture sends a person's drag through the pane's own handlers.

| Argument | What it does |
| --- | --- |
| `--frames FRAMES` | Frames to time while the pane turns once (240) |
| `--density DENSITY` | Device pixels per CSS pixel to draw at, to price the pixels |
| `--gesture GESTURE` | `rotate` or `pan` sends a person's drag through the pane's own handlers; `open` times opening PATH, stage by stage |
| `--cancel-after CANCEL_AFTER` | With --gesture open: close the tab after this many ms |
| `--task-probe` | With --gesture open: time the longest main-thread task |
| `PATH` | With --gesture open: the file to open and time |

#### `cavitas manual`

```text
cavitas manual [--app PID] [--present {pop,quiet,hidden}]
```

Print the agent manual.

The skill an agent reads: the workflow and every message.

#### `cavitas skill`

```text
cavitas skill [--app PID] [--present {pop,quiet,hidden}] [--claude | --agents | --dir DIR] {install}
```

Install the agent manual as the skill `cavitas`.

Writes SKILL.md where Claude Code reads skills (~/.claude/skills/cavitas), or other agents (--agents: ~/.agents/skills/cavitas), or under --dir.

| Argument | What it does |
| --- | --- |
| `ACTION` | `install` |
| `--claude` | Write to `~/.claude/skills/cavitas` (the default) |
| `--agents` | Write to `~/.agents/skills/cavitas` |
| `--dir DIR` | Write under this directory instead |

#### `cavitas link`

```text
cavitas link [--app PID] [--present {pop,quiet,hidden}] [--off] [host]
```

Join the app's Workspace to a cloud cavitas, or end it.

HOST is a name of this account's SSH configuration (ssh HOST must work without a password): the app forwards that cloud's socket over SSH and the two Workspaces become one. --off ends a link (every link, with no HOST); with neither, says what the app is linked to.

```bash
cavitas link cluster
```

| Argument | What it does |
| --- | --- |
| `HOST` | A name of this account's SSH configuration; with neither HOST nor `--off`, says what the app is linked to |
| `--off` | End the link to HOST, or every link with no HOST |

#### `cavitas sessions`

```text
cavitas sessions [--app PID] [--present {pop,quiet,hidden}]
```

Every cavitas this machine can reach.

The app's links and, through each, the cloud's Workspaces, its linked Macs and its jobs; on a machine with no app, the cloud cavitas running there.

### Python package only

#### `cavitas PATH`

```text
cavitas PATH [PATH ...] [--port PORT]
```

Every path in its own pane of one split page, turned and stepped together. The page is served until Ctrl-C at an address that is printed, and opened in a browser wherever one can be reached: on this machine's desktop, or through the editor whose terminal this is. Over plain SSH the address is served read-only on the interface your ssh came in on. The other commands are: show, batch, export, describe, tolerance, trace, static, embed, device, layers, viewing, watch, set, keywords, select, selection, annotate, covering, shot, check, signoff, call, state, launch, apps, present, open, close, focus, window, windows, split, group, graphics, measure, issue, manual, skill, sessions, link

| Argument | What it does |
| --- | --- |
| `PATH` | Structure or trajectory files; one or more |
| `--port PORT` | Serve on this port (8765) |

#### `cavitas show`

```text
cavitas show [--cavities | --no-cavities] [--bonding BONDING] [--guest GUEST] [--auto-guests]
             [--guest-start GUEST_START] [--mode {auto,popup,serve}] [--port PORT] [--host HOST] [--link]
             [--backend {auto,native}] [--query QUERY] [--of OF] [--fps FPS] [--autoplay]
             [--kind {structure,frames}]
             path [path ...]
```

Put structures on screen, locally or over SSH.

One path is the single view. Several are a set to step through -- with --query saying what produced it -- or, when they are frames of one structure, a sequence played at --fps. Over SSH the page is served on a loopback port and the ssh -L line to reach it is printed; inside a batch job the reverse forward to the login node is attempted first, so the line a laptop types does not change. --link asks instead for an address that needs no forward: the editor opens one, and over plain SSH the page is served read-only, behind a secret path, on the address your ssh came in on.

| Argument | What it does |
| --- | --- |
| `path` | Structure files to show; one or more |
| `--cavities`, `--no-cavities` | Find and draw labelled cavities (on by default; --no-cavities draws the structure alone) |
| `--bonding BONDING` | JSON Bonding file used by search and viewer |
| `--guest GUEST` | Size cavity detection to a guest such as CO2 |
| `--auto-guests` | Detect finite guest molecules and omit them from the cavity search |
| `--guest-start GUEST_START` | Treat this zero-based site index and every later site as guest atoms |
| `--mode MODE` | How to show it; auto pops up a window locally and serves a page over SSH; one of `auto`, `popup`, `serve`; default `auto` |
| `--port PORT` | Serve on this port (implies --mode serve) |
| `--host HOST` | Interface to serve on (default loopback, or the address --link decides) |
| `--link` | Serve the page at an address you can click. In an editor's terminal the editor forwards the port and opens it; over plain SSH the page is served read-only, behind a secret path, on the address your ssh came in on. Implies --mode serve |
| `--backend BACKEND` | Which engine finds the Voronoi vertices cavities are drawn from; one of `auto`, `native`; default `native` |
| `--query QUERY` | What produced this set, such as 'margin < 0.2 A'; naming it makes several paths a set |
| `--of OF` | How many structures the set was filtered out of |
| `--fps FPS` | Frames a second, for a sequence of frames |
| `--autoplay` | Start a sequence playing |
| `--kind KIND` | Settle the dispatch by hand, when the guess is wrong; one of `structure`, `frames` |

#### `cavitas batch`

```text
cavitas batch [--guest GUEST] [--pattern PATTERN] [--recursive] [--top-k TOP_K]
              [--min-radius MIN_RADIUS] [--auto-guests] [--bonding BONDING] [--backend {auto,native}]
              [-o OUTPUT]
              directory
```

Run cavity detection over a directory of structures and print one table.

| Argument | What it does |
| --- | --- |
| `DIRECTORY` | Folder of structures to read |
| `--guest GUEST` | Mark which cavities admit this guest, such as CO2 |
| `--pattern PATTERN` | Which files to read (default *.cif) |
| `--recursive` | Descend into subdirectories |
| `--top-k TOP_K` | Keep only the k largest cavities per structure |
| `--min-radius MIN_RADIUS` | Ignore cavities below this free radius |
| `--auto-guests` | Detect finite guest molecules and omit them from each cavity search |
| `--bonding BONDING` | JSON Bonding file used by every search |
| `--backend BACKEND` | Which engine finds the Voronoi vertices cavities are drawn from; one of `auto`, `native`; default `native` |
| `-o`, `--output OUTPUT` | Write the table here instead of to stdout |

#### `cavitas export`

```text
cavitas export --guest GUEST -o OUTPUT [--pattern PATTERN] [--recursive] [--top-k TOP_K]
               [--bonding BONDING] [--poses {searched,existing}] [--cache CACHE] [--workers WORKERS]
               [--timeout TIMEOUT] [--documents DOCUMENTS] [--backend {auto,native}]
               directory
```

Find cavities and place a guest in each, over a corpus, as an OPTIMADE pose vocabulary.

One cavity search and one guest insertion per structure, written as the guest-pose vocabulary: nested records in poses.jsonl, one flat row per guest in guest_poses.parquet, the frame scalars in frames.parquet and poses.csv. Runs one process per core, so run it in a job and not on a login node. A re-export of an unchanged corpus reads the cache and does no geometry.

| Argument | What it does |
| --- | --- |
| `DIRECTORY` | Folder of structures to read |
| `--guest GUEST` | The molecule to place, such as CO2, or a path to one; required |
| `-o`, `--output OUTPUT` | Directory to write the store into; required |
| `--pattern PATTERN` | Which files to read (default *.cif) |
| `--recursive` | Descend into subdirectories |
| `--top-k TOP_K` | Fill this many of the widest cavities per structure (default 3, 0 for all) |
| `--bonding BONDING` | JSON Bonding file recorded in every export |
| `--poses POSES` | Searched places a fresh guest in each cavity; existing reports the guest each frame already had, where it already sits, which is the question a loaded corpus asks; one of `searched`, `existing`; default `searched` |
| `--cache CACHE` | Where finished records are kept (default from cavitas.json) |
| `--workers WORKERS` | Processes to run (default $NCPUS, then the core count) |
| `--timeout TIMEOUT` | Seconds one structure may take before it is abandoned |
| `--documents DOCUMENTS` | Also write one <stem>.guest_pose.json per structure here, for optimade-maker |
| `--backend BACKEND` | Which engine finds the Voronoi vertices cavities are drawn from; one of `auto`, `native`; default `native` |

#### `cavitas describe`

```text
cavitas describe [-o OUTPUT] [--by BY] [--presentation PRESENTATION]
                 [--write-presentation WRITE_PRESENTATION]
                 store
```

Draw four plates over an exported pose store.

What a store holds: the poses by group as rings, the groups against how many guests each structure carries, each group's share of the poses against its share of the structures, and margin, closest contact and free radius as densities over quantile strips. Every composite's panels are written on their own as well, each plate's numbers land in a CSV beside it, and describe.json carries the store's own settings digest -- which is how a reader proves the figures describe the search that produced the records. Given no --by, the store decides: cavitas wrote those columns and knows how many values each holds.

| Argument | What it does |
| --- | --- |
| `STORE` | A directory 'cavitas export -o' wrote |
| `-o`, `--output OUTPUT` | Directory to write the figures into |
| `--by BY` | The column to group by, such as closest_contact_framework_element or cavity_label. Given twice, the second is the inner ring of the first plate; repeat it for more |
| `--presentation PRESENTATION` | A presentation file: titles, units, colours, heights and type sizes |
| `--write-presentation WRITE_PRESENTATION` | Write every appearance key at its built-in value here, and draw nothing |

#### `cavitas tolerance`

```text
cavitas tolerance [-o OUTPUT] [--guest GUEST] [--pattern PATTERN] [--recursive] [--limit LIMIT]
                  [--bonding BONDING] [--symprec SYMPREC] [--top-k TOP_K] [--min-radius MIN_RADIUS]
                  [--include-guests] [--backend {auto,native}] [--presentation PRESENTATION]
                  directory
```

Check what the symmetry tolerance does to these structures' cavity labels.

A cavity label's letter is the symmetry family the search put the cavity in, and which cavities count as one family is decided by label_symprec. The same eight cavities group into two families at one tolerance and eight at another, and nothing warns you: the labels come back well formed either way. This finds the cavities once per structure, regroups them at every tolerance on a ladder, and draws where your material's answer stops changing. The tolerance to use is a question about the material, so run this before trusting a letter.

| Argument | What it does |
| --- | --- |
| `DIRECTORY` | Folder of structures to read |
| `-o`, `--output OUTPUT` | Directory to write the plate into |
| `--guest GUEST` | Size the search to this guest, such as CO2 |
| `--pattern PATTERN` | Which files to read (default *.cif) |
| `--recursive` | Descend into subdirectories |
| `--limit LIMIT` | Scan only the first this many structures, in sorted order (default all) |
| `--bonding BONDING` | JSON Bonding file used by every search |
| `--symprec SYMPREC` | A tolerance to scan, in angstroms; repeat for a ladder of your own |
| `--top-k TOP_K` | Group only this many of the widest cavities per structure (default all) |
| `--min-radius MIN_RADIUS` | Ignore cavities below this free radius |
| `--include-guests` | Leave any guest molecules in the framework. Off by default: the symmetry a label groups by is the host's, and a framework still holding its guests is read as P1 whatever the tolerance |
| `--backend BACKEND` | Which engine finds the Voronoi vertices cavities are drawn from; one of `auto`, `native`; default `native` |
| `--presentation PRESENTATION` | A presentation file: titles, units, colours, heights and type sizes |

#### `cavitas trace`

```text
cavitas trace -o OUTPUT [--shift SHIFT] [--turn TURN] [--no-snap] [--remember REMEMBER] [--axes AXES]
              [--light RIGHT UP] [--theme {light,dark,print}] [--size SIZE] [--dpi DPI] [--margin MARGIN]
              [--camera-angles X Y Z] [--camera-zoom CAMERA_ZOOM] [--length-scale LENGTH_SCALE]
              [--outline {none,merged,frame}] [--ghost GHOST] [--title TITLE]
              source
```

Draw a band as one still, at the poses a reader can tell apart.

cavitas.trace_band on the command line. A pose is drawn again once the moving molecule has slid --shift angstroms or turned --turn degrees since the last one; either is enough. --remember keeps each picture's settings in a JSON file under its file name, so the same command with no options draws the same picture.

| Argument | What it does |
| --- | --- |
| `SOURCE` | A directory of NN.cif images |
| `-o`, `--output OUTPUT` | The picture to write, e.g. band.png; required |
| `--shift SHIFT` | Angstroms the centre must slide to be drawn again (1.2) |
| `--turn TURN` | Degrees it must turn on the spot to be drawn again (35) |
| `--no-snap` | Keep the camera angles as given |
| `--remember REMEMBER` | JSON file keeping each picture's settings |
| `--axes AXES` | A corner such as bottom-left, 'box top-right', or off |
| `--light RIGHT UP` | Degrees from the camera |
| `--theme THEME` | `light`, `dark` or `print` |
| `--size SIZE` | 1280x960 pixels, or 85mm, or 85mmx60mm with --dpi |
| `--dpi DPI` | The printed resolution a size in mm is written at |
| `--margin MARGIN` | Pixels of air around the cropped picture (8) |
| `--camera-angles X Y Z` | Degrees about x, y and z |
| `--camera-zoom CAMERA_ZOOM` | 1 is the opening framing |
| `--length-scale LENGTH_SCALE` | One ångström drawn this long: 2mm, 0.2cm, 0.08in or 5.7pt with --dpi, or 40px; replaces --camera-zoom |
| `--outline OUTLINE` | `none`, `merged` (the stack as one shape) or `frame` (each pose) |
| `--ghost GHOST` | How far the earliest pose recedes, from 0 to 1 |
| `--title TITLE` | The caption drawn on the picture |

#### `cavitas static`

```text
cavitas static scene destination
```

Freeze a saved scene for offline viewing.

| Argument | What it does |
| --- | --- |
| `SCENE` | Saved .cavitas.json scene |
| `DESTINATION` | New folder, or .html for a small inline scene |

#### `cavitas install`

```text
cavitas install zip
```

Install the feature in a zip, for the app and for notebooks. An installed feature can do anything you can do on this computer.

| Argument | What it does |
| --- | --- |
| `ZIP` | The feature's zip |

#### `cavitas feature`

```text
cavitas feature {list,on,off,remove,new,dev,pack} ...
```

The installed features, and writing one.

| Argument | What it does |
| --- | --- |
| `VERB` | One of the rows below |
| `list [--json]` | The features installed here: id, version, on or off, name |
| `on ID`, `off ID` | Turn a feature on or off, for every viewer opened from now on |
| `remove ID` | Remove a feature, its Python included |
| `new NAME` | Write a feature that runs as it is, in a folder of its name |
| `dev FOLDER [STRUCTURE] [--port PORT]` | Serve a page that runs the feature in a folder, on an example run or a file of yours, and starts it again whenever a file of it changes |
| `pack FOLDER` | Check the feature in a folder as an installer would and write its zip |

#### `cavitas embed`

```text
cavitas embed [--features FEATURES [FEATURES ...]] [--exclude EXCLUDE [EXCLUDE ...]] [--parts]
              structure out
```

Write a structure as a small sealed HTML embed, with the features chosen.

| Argument | What it does |
| --- | --- |
| `STRUCTURE` | Any structure file cavitas reads, or a saved .cavitas.json scene |
| `OUT` | The .html page to write |
| `--features FEATURES` | Features to take, or "auto" (the default: what the scene uses) |
| `--exclude EXCLUDE` | Features to leave out |
| `--parts` | Write the data apart, beside the page as OUT.state.json, for a host that keeps an embed's state |

#### `cavitas device`

```text
cavitas device [--port PORT] {test}
```

Measure how this machine's browser draws large scenes fastest.

test serves a page that draws generated scenes only, times each layout on this machine's GPU, and keeps the result in ~/.config/cavitas/devices.json for every viewer opened afterwards. A layout changes speed, never the picture.

| Argument | What it does |
| --- | --- |
| `ACTION` | `test` |
| `--port PORT` | Loopback port to serve the page on (any free one) |

#### `python -m cavitas.export_ppt_models`

```text
python -m cavitas.export_ppt_models [--cavities] [--cavity-guest CAVITY_GUEST]
                                    [--guest-start GUEST_START] [--backend {auto,native}]
                                    cif [cif ...]
```

Export same-name, single-cell GLB models for insertion into PowerPoint.

| Argument | What it does |
| --- | --- |
| `CIF` | CIF file(s) to export; one or more |
| `--cavities` | Detect and include labelled cavity spheres |
| `--cavity-guest CAVITY_GUEST` | Size cavity detection to a guest such as CO2 |
| `--guest-start GUEST_START` | Treat this zero-based site index and every later site as guest atoms |
| `--backend BACKEND` | Which engine finds the Voronoi vertices cavities are drawn from; one of `auto`, `native`; default `auto` |

## The page handle

Every page cavitas draws, a notebook's, a served page, an exported page or one mounted with `<cavitas-studio>`, puts
a handle on `window.cavitas` once its scene has opened (`handle.automation()` returns the same object to a page that
mounts cavitas itself). A browser script, a test or an agent driving a headless browser reads and changes the page
through it, as `cavitas.stills` does:

```js
await page.waitForFunction(() => window.cavitas);
await page.evaluate(() => window.cavitas.ready());
await page.evaluate(() => window.cavitas.setSettings({ fog: 2.5 }));
await page.evaluate(() => window.cavitas.setCamera({ angles: [0, 45, 0] }));
const png = await page.evaluate(() => window.cavitas.capture({ crop: true }));   // a data URL
```

A split page's `window.cavitas` carries `panes`, one handle a pane (null for a pane not made yet), `timeline()`
and `start()`; each pane's handle is the scene handle below. The members defined in `web/src/lib/automation.ts`
(`Automation`) are the whole of it; `tests/test_docs_coverage.py` fails when one has no row here.

| Member | What it does |
| --- | --- |
| `frames` | How many frames this page carries. 0 when it carries no sequence. |
| `members` | How many members the set has. 0 when the page is a single scene. |
| `setFrame(index)` | Put the playhead on a frame, counted from zero. |
| `setPhase(from, to, phase)` | Park the picture `phase` (0 to 1) of the way from frame `from` to frame `to`, and say whether it could be. The playhead itself is not moved, and no in-between is written to a file; for recorders and tests that need a repeatable in-between. |
| `setMember(index)` | Put the cursor on a member of the set, counted from zero. |
| `setPanel(open, place?)` | Show or hide the settings panel, and, given a place, put it there as a tap on its tile would: `setPanel(true, "properties")`. A place is one of `PANEL_PLACES` (`state/store.ts`): "home", a tile ("cavities", "structure", "selection", "summary", "properties", "scene", "export", "settings") or a page under Settings ("preferences", "interaction", "cache", "cloud", "features", "widgets"). |
| `settings()` | The panel's settings as they stand. |
| `setSettings(patch)` | Move settings the way the panel's own controls do, so they travel as a hand's would. One of a feature is named `<id>.<name>`, such as `org.example.drift.radius`, or by its Python keyword. A name there is none of moves nothing and throws, naming it. |
| `camera()` | The camera as the Scene app's fields read it: angles in degrees, offset in ångström, zoom against the opening framing. |
| `setCamera(camera)` | Move the camera as those fields do; a linked split moves its other panes with it. Partial: what is left out stays. |
| `setList(open)` | Show or hide the list of members. |
| `setBoxPage(open)` | Open the Lattice box page (where a left drag moves the box), or leave it. |
| `setCutPage(open)` | Open the Cut plane page (where a left drag turns the plane), or leave it. |
| `cutPlane()` | The plane the scene is cut by now, in world coordinates, or null for no cut (`viewer/cut-plane.ts`). |
| `setChrome(visible)` | Take everything that is not the picture off the canvas (panel, buttons), or put it back; the camera is re-fitted, since the opening framing centres the structure beside an open panel. |
| `caption(index)` | The frame's own caption, as Python wrote it. |
| `capture(options?)` | The picture the Export tab writes, as a PNG data URL, instead of downloading it. `options`: `scale`, `transparent`, `crop`, `margin` (CSS px), `room` (CSS px an uncropped still gains either side), `density` (device px per CSS px), `fill`, `tileSize` and `part` (`"all"`, `"scene"` without the axis display, or `"axes"` alone); each left out is what the Image fold is set to. Empty before the scene is drawn; a fetched frame's preview is waited out, and refused after two minutes. |
| `settled()` | Resolves once the picture has stopped changing: the scene built and framed, its programs compiled, the last draw at full detail, of a fetched frame's own coordinates and with its density whole, and no draw for 4 frames and 200 ms. Wait on it before a capture. A picture that never rests (playback, spin) resolves after 10 s. |
| `ready()` | Resolves once the scene is built and framed on a context the GPU has not taken away, its programs compiled, the page's face loaded and its features started (ten seconds at most): all a still needs from a page that opened with its controls already off (`panelOpen`, `showPanelToggle` and `showChrome` false), whose opening framing is the picture's own. |
| `opening()` | How long each stage of opening this scene took, in milliseconds, by stage name. |
| `renderer()` | The viewer object itself, for a driver that measures rather than drives (`web/src/viewer/gl/viewer.ts`); null before the scene is built. |
| `primitives()` | How many of the scene's twinned meshes the last frame drew as points, atom quads, stick triangles and stick quads, and the bond policy the page booted with (`viewer/gl/primitives.ts`). Null before the first frame. |
| `renderedBy()` | Which backend drew the last frame and, where WebGL did, why not WebGPU (`viewer/gpu/backend.ts`). |
| `loseWebGpu()` | The WebGPU device destroyed as a lost one is, to check what follows; nothing where WebGPU has drawn nothing. |
| `webGpuPicture(whole?)` | The last WebGPU frame drawn again, culled unless `whole`, as RGBA rows top first; null where WebGPU has drawn nothing. |
| `webGpuBytes()` | The bytes the WebGPU drawer holds on the card, by what they hold (rows, positions, shapes, culling, targets); null where WebGPU has drawn nothing. |
| `testDevice(options?)` | Measure this machine on generated scenes, as `cavitas device test` does, and return the profile; nothing is kept (`spec/rendering/device-profile.md`). |
| `points()` | Every atom the scene is drawing, in world coordinates; empty before the scene is built. |
| `hit(x, y)` | The atom, the layer's piece or the level surface drawn at a point of the canvas, in CSS pixels from its top left (`viewer/hit.ts`), as a promise; null over neither. |
| `outlineFragments()` | Molecules of a part with `edge_copies="one"` drawn with no whole copy, whose every piece therefore keeps the edge. |
| `cellBox()` | The lattice box as the camera stands, in CSS pixels of the canvas: the bounds of its projected corners, the same at any density and with nothing drawn. Null before the scene is framed. |
| `setMarks(marks)` | Lay arrows, legends and text over the scene's own for every picture from now on, in the document's own fields (`arrows`, `arrowLegend`, `legend`, `text`, `atomText`, `cavityText`), which Python's `cavitas.stills` writes. A picture inks them and the live canvas shows their text; the scene is not rebuilt. |
| `gpu()` | What draws this page: the WebGL renderer the browser reports, such as `ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device ...))` for a CPU, so a script can say how its picture was drawn. Empty when the browser hides it. |
| `arrows(which?)` | The motion arrows a picture of this frame inks, and the ones it leaves out with why (`viewer/arrows.ts`). `"painted"` returns the ones the last saved picture actually inked, in its CSS pixels, so a check of the picture reads what is on it. |
| `text(which?)` | The text labels (Python's `text=`) a picture of this frame inks (`viewer/labels.ts`), and the ones left out with why; `"painted"` as for `arrows`. |
| `atomText(which?)` | The text printed on atoms (Python's `atom_text=`) a picture of this frame inks, and the atoms left out with why. |
| `cavityText(which?)` | The text printed on cavity markers (Python's `cavity_text=`) a picture of this frame inks, and the cavities left out with why. |
| `shownText()` | The text the live canvas shows over the scene now (`viewer/live-text.ts`): every `text=` label, shape `text`, `atom_text` and `cavity_text` in view, each with its kind, its anchor and box in CSS pixels of the canvas, size, colour, border colour and the border's reach in em. |
| `covering(target, options?)` | What stands in front of `target` (a site index, `{site, image}`, `{sites}`, `{part}`, `{shape}`, `{cavity}`, or a list of these) on the canvas now: atoms, sticks, shapes and cavity markers nearer the camera where they overlap its footprint, grown by `options.margin` CSS px or `options.marginAngstrom` Å. The same result `view.covering` and `cavitas.covering` give (`docs/covering.md`). Throws, naming it, on a target that names nothing drawn, or before the scene is built. |
| `legend(which?)` | The key Python's `legend=` asks for (`viewer/legend/legend.ts`): its size, where every entry, swatch, bar and tick stands in CSS pixels of the key, and what it left out with why; `"painted"` as for `arrows`. Null when the scene asks for no key, or, painted, before a picture of it was saved. |
| `markers()` | How far each cavity marker stands from where its document puts it, by label: zero everywhere except part way through a step between two members, where a matched cavity slides in from where it was. |
| `fading()` | How many atoms are fading in and out (a quarter of a second after the drawn set changed; both 0 at rest), how far in the moving box's surroundings are (0 at rest, 1 while it moves), and how many atoms they hold. |
| `clearance(label)` | The margin of one guest's pose on the frame on screen: its tightest pair's separation less that pair's collision diameter, in angstroms, or null when it has no framework to meet. Beside `markers` for the same reason: the page no longer prints it. |
| `timeline()` | When this page reached each point of its startup, in milliseconds from its opening: one row for a lone viewer, one a pane for a split page, whose shell answers it. A mark not yet reached is null. |
| `frameStream()` | What a streamed sequence holds: `held` bytes kept and the `budget` they may reach, `count` frames, `version(i)`, `coordinates(i)` and `exact(i)` for one frame, the `buffered` runs of exact frames, bytes `received`, `requests` in flight and queued, the background `fill`, `detailGroups` of `groups` drawn in detail, and the `downloadRate` in bytes a second. Null for frames carried in the page. |
| `probe()` | What playback did, when a test set `window.__CAVITAS_PROBE__` before the page loaded (`lib/probe.ts`); else null. |
| `playbackReport(from?)` | The probe's playback summed since `from` ms (`lib/probe.ts` `playbackReport`). |
| `panes` | A split page only: one scene handle a pane, in the layout's order, null for a pane not made yet; reading it starts the page if it was waiting to be seen. |
| `start()` | A split page only: start the page now, if it is still waiting to be seen. |
