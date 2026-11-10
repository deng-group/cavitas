# Desktop: the cloud link

## Demand

An agent in the cloud controls the cavitas on the Mac (user, 2026-11-04):

> "what I am thinking here is how to make cloud agent control local cavitas, one way for it is cloud cavitas can be
> triggered by agent, and local cavitas can be triggered by agent, which cloud and local then can sync, so when agent
> control cloud cavitas local cavitas respond and this works both ways when a link is established. cloud cavitas runs
> on login node in backend. when loading somehting, local cavitas always pulls (download) data from cloud"

Answers to the questions that followed (same day):

- A file opened from the Mac's own disk while linked: "cloud agent can check whats on local and can pull if necessary."
- Both sides changed while the link was down: newest change wins.
- What stays in step: everything in the scene.

Three consequences the user drew from it (same day):

> "this means 1. clean and thorough setting control becomes more important. 2. local agent can check which session
> is on cloud and vice versa. 3. be prepared for muli local cavitas and cloud (1 to many or many to many)."

## The two sides

- **Cloud cavitas** is a service that runs in the background on a server's login node and keeps running when no Mac is
  linked. It holds a Workspace: tabs, splits, the frame mode and links, and each pane's camera, frame, playback,
  selection, measurements and viewer settings. It opens files on the server. Agents there drive it.
- **Local cavitas** is the Mac app (`app.md`, `workspace.md`). Agents on the Mac drive it with the `cavitas` command (below).
- **On a machine with no app, the app's verbs reach the cloud cavitas there** (`cavitas open`, `close`, `focus`,
  `split`, `group`, `call`), so an agent on the server drives the cloud with the same commands an agent on the Mac uses.
  *(proposed, 2026-11-05)*
- **Both are driven with one message set**, the agent channel's (`spec/agent/channel.md`): `app.state`, `tab.open`,
  `tab.close`, `tab.focus`, `group.split`, `group.set`, `view.set`, `selection.*`, `app.capture`. An agent does not
  need to know which side it is talking to. The same `cavitas` command drives either (below).

## One command: `cavitas`

*(user, 2026-11-04, on `cavitas-app`: "consider consistent command, ie, cavitas directly?")*

- **The command is `cavitas` on every machine**, with one set of verbs whatever answers it: the Python package's
  entry point where Python is installed, the app's own native client on a Mac with no Python. An agent learns one
  command and uses it on the server, on the Mac and across the link.
- **One verb set**, the union of today's two, each thing named once *(proposed, 2026-11-04; the table below)*. What
  the shell verbs already called a thing keeps that name; the app's verbs join them; where two names meant one thing,
  one is kept and the other stays as its alias.
- **Both implementations answer the same verb the same way**, held to it by a test that runs each verb through both
  against one stand-in app and compares the requests the app heard, what was printed and the exit code
  (`tests/test_one_command.py`). Where both are installed on one machine, either one works and they find the same
  apps (one descriptor folder, `~/.cache/cavitas/agent/`). The native client reaches the apps only: a notebook's or a
  served page's views live in a Python interpreter, and where Python is, its `cavitas` reaches both. *(proposed)*
- **`cavitas-app` is gone**, with no alias (user, 2026-11-04: "we can depreciate cavitas-app fully no back
  compactibility needed"). Its verbs are `cavitas` verbs; its `state` is `viewing`, its `frames MODE` is `group
  --frames MODE`, and its `link KEY=on|off` is `group KEY=on|off`, since `link` is now the cloud link's.

### The verbs *(proposed)*

Every verb takes `--view V` (an id, a prefix of one or a title; `--pane` is its alias), `--app PID` (which app, when
more than one runs) and `--present pop|quiet|hidden` (`spec/agent/channel.md`), before or after the verb.

Without `--view`, a verb acts on the only view open; when every view open is one app's (or that app has none), on the
pane that app is showing; otherwise it is refused, naming `cavitas viewing`.

**Views**: a notebook's, a served page's, or a pane of the app.

| verb | does | message |
|---|---|---|
| `viewing [--json]` | every view and what it shows, and each app's windows, groups and tabs; alias `state` (= `viewing --json`) | `views`, `view.state`, `app.state` |
| `watch [--once] [--timeout S]` | one JSON line per pick, frame change or tab change | `events` |
| `set [--frame N] [--camera-angles X Y Z] [--camera-offset X Y Z] [--camera-zoom Z] [--settings JSON] [--option K=V] [K=V ...]` | the frame, camera and every View keyword | `view.set` |
| `keywords [--json]` | every keyword `set` takes | `view.keywords` |
| `select [--mode highlight\|isolate\|frame] SITE[@FRAME][+i,j,k] ...` | pick atoms on the person's screen | `view.show` |
| `selection` | what the person has picked | `selection.get` |
| `annotate [--arrows J] [--text J] [--atom-text J]` | picture annotations | `view.annotate` |
| `covering --target J [--margin PX] [--margin-angstrom A]` | what stands in front of a target | `view.covering` |
| `shot [--size WxH] [--window] (-o OUT \| OUT)` | an exact picture; `--window` is the app's whole window | `view.capture`, `app.capture` |
| `check [--names ...] [PATH]` | `cavitas.checks` on a view, or on a file (Python only) | `checks.run` |
| `signoff --decision D [--note N] [--out PATH]` | a provenance record | `signoff.record` |
| `call METHOD [JSON]` | any message by name | that message |

**The app** (Mac and Windows), reached through its descriptor and socket by either implementation.

| verb | does | message |
|---|---|---|
| `launch` | start it, quiet unless `--present` says otherwise; a running app is only told how to present itself | `app.present`, `app.state` |
| `apps` | the apps running on this machine: pid and title | (descriptors) |
| `present MODE` | how the running app presents itself | `app.present` |
| `open PATH [--split right\|down] [--group G] [--topology PATH]` | a tab | `tab.open` |
| `close P`, `focus P`, `window P`, `windows` | a tab closed, shown, moved to a window of its own; every window | `tab.close`, `tab.focus`, `tab.window`, `app.windows` |
| `split P right\|down` | a copy of a pane beside it | `group.split` |
| `group [--frames leading\|normalize] [rotation=on pan=on zoom=on playhead=on]` | how the split showing spreads frames and what it links | `group.set` |
| `graphics`, `measure [--frames N] [--density D] [--gesture rotate\|pan]` | what draws, and how fast | `app.graphics`, `app.measure` |
| `manual`, `skill install [--claude\|--agents\|--dir DIR]` | the agent manual, printed or installed as the skill `cavitas` | (built in) |

**The cloud link**, reserved: `sessions` and `link` answer "not built yet" (exit 2) until the link lands.

**The Python package's own**: `cavitas PATH ...`, `show`, `batch`, `export`, `describe`, `tolerance`, `trace`,
`static`, `device`, and `check PATH`. The native client refuses them by name and says how to get them (`pip install
cavitas`, or `cavitas open PATH` to open the file in the app).

**Answers.** A verb prints its answer as JSON on stdout (`viewing` and `keywords` print text unless `--json`) and
exits 0. A refusal is two lines on stderr, `cavitas VERB: what was missing` and `  fix: the command that supplies
it`, and exit 2; `watch --timeout` reached is exit 4.

**Installed.** The app bundle ships the native client as `cavitas` beside its own executable. Help → Install Command
Line Tool links it into `~/.local/bin` and installs the skill `cavitas`, removing the `cavitas-app` link and skill an
older app installed; a `cavitas` already there that is not the app's (Python's entry point) is left alone, since it
answers the same verbs.

## The Cloud app

*(user, 2026-11-04: "make cloud connect a app (of cavitas)")* Connecting is an app of cavitas, a page under the panel's
Settings beside Cache and Interaction (`spec/panel/settings.md`), so a person does by hand what an agent does with `cavitas link` and
`cavitas sessions`:

- **Connect and disconnect** to a cloud by name, with the link's state: connected, connecting, down since
  when, last heard from.
- **Sessions**: what is on the other side (its Workspaces, tabs and files, the Macs linked to it), as `cavitas
  sessions` gives it; open any of them here.
- **This pane's place**: whether its file is the cloud's or this Mac's, its hash, and whether the other side holds
  it; pull or push it.
- **Recent changes across the link**: what changed, on which side, by whom (a person or an agent by name).
- It is an app like the others: a glyph on home, its own page, no setting of its own beyond the clouds it knows.
  *(proposed)*

### Whether this window can link, said in the app

*(user, 2026-11-06: "cloud interface u need to explain, e.g. by gui if user can conenct to their cloud cavitas")*
Someone who has never linked learns from the Cloud app itself what a link is and whether theirs can be made:

- **One line says what cloud cavitas is** while nothing is linked: it runs on the server's login node, and linked,
  this window and the server share one Workspace.
- **The host is explained under its field**: a host in `~/.ssh/config`, or `user@address`; `ssh` to it must work
  without a password. The app accepts both (`rust/cavitas-desktop/src/cloud_link.rs`, `host_name`); a host is never
  read by ssh as an option.
- ~~The host is checked as it rests (0.7 s after the last key)~~: superseded the same day, below. The host is
  checked when Test or Link is pressed, in steps:
  1. *Reach HOST over SSH*: `ssh -o BatchMode=yes HOST`, which never asks for a password.
  2. *Cloud cavitas on HOST*: running, stopped (a descriptor whose process is gone) or not running. Read by one shell
     line over the same SSH call; it reads no secret and changes nothing (`link_check`).
  3. *Link this window*: shown once it can be taken, linking while it runs.
- **A failed step says why in one sentence and the one thing to do**, with a line to type and a copy button where
  there is one: an unknown host (name it in `~/.ssh/config`, or type `user@address`); a host key not yet accepted
  (`ssh HOST` once in Terminal); a key refused or a password asked (make `ssh HOST true` work without one); no answer
  (check the network or VPN); cloud cavitas not running or stopped (`~/cavitas/web/scripts/cloud-up.sh` on the
  server, kept up by the guide's crontab lines). Steps after a failed one are not reached, so one problem reads as
  one. ssh's own banners are not shown as the reason.
- **Linked, the card says what is shared** (tabs, splits, frames, cameras and scene settings, newest change wins),
  what stays on the Mac (window size, light or dark), and that Unlink ends the sharing with each side keeping what
  it has.

### Nothing by itself; clouds are set up in the app

*(user, 2026-11-06, on the Cloud app checking a pre-filled host as it opened: "link should not be automatic and
should have gui to set it up"; then "also it should enable user to perform cloud setting via gui as well")*

- **Nothing is offered, checked or linked by itself.** No host is filled in; no SSH call is made until Test, Link or
  Settings is pressed. A link already made still links again by itself when it drops (below).
- **A cloud is set up in a form**: a name (what the app and `cavitas link NAME` call it), the server's address, a
  user, a port and an SSH key file (Choose… opens the system's picker). An empty address means the name is a host of
  the account's own `~/.ssh/config`. Save checks every field, so nothing typed becomes an ssh option or another
  line, and keeps the clouds on the Mac in `~/.config/cavitas/clouds.json`. The app writes them as
  `~/.config/cavitas/clouds.ssh_config`, one `Host` block a cloud, ending `Include ~/.ssh/config`, and every ssh of
  the link reads it with `-F` (`rust/cavitas-desktop/src/cloud_link.rs`, `cloud_save`). Each cloud has Edit (and
  Remove there), Test, Link and Settings.
- **The cloud's own settings are set in the app**: Settings reads the server's `cloud.json` over SSH and shows which
  runner its jobs go to (None, SSH node, PBS, Own command, Server) with that runner's options, the jobs' Python and
  cavitas checkout. Save writes it whole through a file beside it, keeping keys the form does not know. Cloud
  cavitas reads it when it starts, so Restart cloud cavitas stops the process its descriptor names and starts it
  again with its own `cloud-up.sh`; a linked window links again by itself.

## The link

- **The link never holds up the window.** Every ssh round trip, forward, pull and push runs off the window's thread,
  and the Mac sends one push at a time, what changed meanwhile going in the next (user, 2026-11-09: "rgiht now its
  kind of laggy I dont know if its due to ssh sync. if it is, it need to be async so that it dont trigger lag").

- **The Mac opens it**, as one outbound SSH connection to the login node. The server cannot open a connection to the Mac,
  and nothing new listens on either machine: the cloud service answers on a socket file under
  `~/.cache/cavitas/agent/` that only the account can open, never a TCP port, which any user of a shared login node
  could reach. *(proposed)*
- **While linked, the two are one Workspace.** A change made on either side, by a person or an agent, is applied on
  the other. An agent driving the cloud moves the Mac's picture; a person or agent on the Mac moves the cloud's state.
- **Each change travels as its message**, stamped with the side, the time and a sequence number, so an echo is never
  applied twice. *(proposed)*
- **Newest change wins.** Each field of the state (a tab, a split, a pane's camera, its frame, its selection, a
  setting) keeps whichever side changed it last. While the link is down both sides go on working alone; when it
  comes back, each field takes the newer of the two.
- **Everything in the scene is synced.** Not synced: the Mac window's size and position, and light or dark
  appearance, which belong to the machine.
- **Drags stay local and fast.** A rotation, pan, zoom or frame drag is drawn on the side doing it at full speed; the
  other side is sent the camera or frame at a steady rate during the drag and exactly where it ended. *(proposed)*
  The rule that a linked operation changes every linked pane at once (`spec/split/linked-camera.md`) holds within
  each side.

## Data

- **Loading happens in the cloud, and the Mac pulls the data.** A file opened through the cloud is read from the server;
  the Mac downloads it over the link and draws it with its own readers and renderer, as it draws a file of its own.
- **A download is kept.** The Mac keeps what it pulled, named by the content's hash, so a file reopened, a tab
  restored or a link re-established downloads nothing that is already there. *(proposed)*
- **A notebook's view is cloud data too.** A View served by a notebook or script on the server (`app.md`, "Notebook links
  open in the app") reaches the Mac over the same link, with no browser and no tunnel set up by hand.
  - It joins the cloud Workspace only when asked: `cavitas open <address>` on the server, with the address
    `View.open_link()` gives (`http://127.0.0.1:<port>/cavitas-<ten hex>/`), makes it a tab there. *(proposed,
    2026-11-05: the default the handover named, for the open question below)*
  - The cloud reads the view's scene on its own loopback for the linked Mac and carries it over the link; it reads
    only the `data` of a view that is one of its tabs, and nothing else on the loopback. *(proposed)*
- **A file from the Mac's own disk stays on the Mac.** Its tab is part of the shared Workspace, so a cloud agent sees
  it, its name and what it holds, and can pull the file to the server when it needs it. *(proposed)* A pulled file lands
  in a folder of the account's own on the server, named by its hash.
  - The tab names the file by its path on the Mac. A cloud agent pulls it with `tab.pull {pane}`; the cloud asks
    the Mac that opened it, the Mac sends the file only if it is the file of one of its own tabs, and the cloud checks
    it against its hash, keeps it in `~/.cache/cavitas/cloud/pulled/<hash>/<name>`, answers with that path and the
    hash, and writes both on the tab's record as its copy. A pull of a file already copied answers at once; a pull
    while that Mac is not linked is refused, naming it. *(proposed, 2026-11-05)*

## Settings: every one addressed, validated and placed

Settings now cross machines and are set by agents as often as by hand, so each must be exact
(`spec/agent/channel.md`, "One route for Python and agents, every setting on it").

- **One registry, both sides.** A setting is the one declared in `web/src/state/schema.ts` and read or set by its
  Python name through `view.set {options}` and `view.state`. Both sides validate every incoming value against that
  schema, field by field; a value the schema refuses is refused by name, never applied in part.
- **Each setting declares where it lives** *(proposed)*, once, beside its declaration: *scene* (synced with the
  pane: colours, radii, labels, cuts), *workspace* (synced with the Workspace: frame mode, links) or *machine* (kept
  by the machine it is on: appearance, window, drawing backend, density and other speed settings, since an M1 and a
  GPU node do not want the same). A setting without a place does not build.
- **Every change says who made it**: the side, and the person or the agent by name, with the time. `view.state` can
  give it for any setting, so an agent can ask why a setting is what it is. *(proposed)*
- **A setting one side does not know** (two versions apart) is kept and passed on untouched, and named in the
  state as not applied there, rather than dropped or guessed. *(proposed)*

## Seeing the other sides

- **Either side lists the others.** `cavitas sessions` *(proposed)* lists every cavitas the caller can reach:
  the local apps on this machine, the cloud services it is linked to, the Macs linked to this cloud, and for each its
  Workspaces, their tabs and files, who is linked to what, and when each was last heard from. A local agent sees what
  is on the cloud; a cloud agent sees what is on each Mac, its Mac-only files included.
- **An agent addresses a side and a Workspace by name**, and a call to one it cannot reach is refused, naming the
  ones it can.

## Many to many

- **Several Macs and several clouds.** A Mac may link to more than one cloud (one server, and another later), and
  one cloud Workspace may be linked by more than one Mac (or more than one app on a Mac). Every side is a peer with
  an id of its own; every Workspace has an id; a link joins two peers for the Workspaces they share.
- **Newest change wins across all of them.** Each change carries a clock that orders it against every other
  side's (a hybrid logical clock) and the peer id to break ties, so every peer reaches the same state whatever order
  the changes arrive in. *(proposed)*
- **A change is passed on, never looped.** A peer forwards what it receives to its other links; each change is known
  by its origin and number, and one already seen is dropped. *(proposed)*
- **Data comes from whoever holds it.** A file is known by its hash, and a peer pulls it from the peer that has it,
  through another if there is no direct link.
- **On the Mac, each Workspace is a window of its own**, named by the cloud it is linked to, so tabs from two clouds
  never mix in one strip. *(proposed)*

## The backend and its queue

*(user, 2026-11-04: "do we need a proper backend server now? I think we do, for automated thing"; "this involves a
queue system, ie lots of cavity compute")*

- **The server is for communication.** *(user, same day: "the idea is more stable communication. yes, server is for
  communication")* Its job is to be always there for agents, automations and Macs to talk to: it carries and records
  what they say to each other, the Workspace and the jobs. It does not decide where compute runs.
- **Cloud cavitas is a proper backend**: always up, not only while someone is linked. The account's crontab starts it
  at boot and a watchdog restarts it within minutes if it stops, since there is no root and no lingering user
  service on the login node. It writes a log, and `cavitas sessions` says how long it has been up. *(proposed)*
- **Work is queued, never run on the login node.** An agent, a person (the Cloud app) or an automation submits a
  job: a cavity search, a check, a batch over the frames of a run or over many files. The backend keeps the queue:
  each job's state, priority, progress, retries, cancel and result. *(proposed: `cavitas job submit | list | show |
  cancel`)*
- **Where a job runs is the user's choice.** *(user: "make it easy for user to use its component and let user make
  the choice")* A runner is chosen in the backend's settings, and can be named per job: PBS (`qsub`), a node over
  SSH, this machine for small work, or a submit command of the user's own design, which is handed each job as a
  script and told nothing of any scheduler. *(2026-11-05)* The backend only hands a job to the runner and hears back
  from it. A
  runner is small because the work itself is the cavity component's, called as it always is (`from cavitas import
  cavity`, `python -m cavitas.cavity`), so any scheduler that can run a command can run cavitas jobs.
- **A job is known by what it was given.** Its inputs are named by content hash with its parameters and the cavitas
  version; a job asked for again returns the result already made, so many repeats cost one run.
- **Results come back to the Workspace.** A finished cavity search becomes the tab's cavities on every linked peer,
  and the job's progress and end are events the Mac app and agents see as they happen.

## The login node

The cloud service only keeps the state, reads files and moves bytes; the login node is shared. Work that is heavy
(a cavity search on a large framework, a check over a long run) is not run there. *(proposed)*

## Not yet decided

- How the Mac starts the link: by hand (`cavitas link <cloud>`), at login, or from the app's own menu.
- Whether a notebook's View on the server should also join the cloud Workspace by itself; today it joins only when asked
  (Data, above).
- Signing in from off the institution's network: the link needs the network or VPN that SSH to the server needs.
