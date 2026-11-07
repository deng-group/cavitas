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
after the verb. `--help` on a verb says everything it takes. A refusal says what was missing and the command that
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
The full verb table is in that spec, under "One command".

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
settings=)`, `show(selections, mode=)`, `annotate(arrows=, text=, atom_text=)`, `covering(target, margin=)`,
`selection()`, `capture(size)`, `checks(names)`, `signoff(decision, note, out=)`. A notebook frame answers only when
no cell is running, so inside a running cell `set`, `show` and `annotate` are queued and `state`, `covering`,
`capture` and `signoff` are refused; run those from a shell. What `covering` returns, and `cavitas.covering`, which
works the same out without a browser, are in [covering.md](covering.md).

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
