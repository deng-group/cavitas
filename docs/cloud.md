# Cloud cavitas and the link

Cloud cavitas is a small service that runs in the background on a server's login node. It holds a
Workspace, the same tabs, splits, frames and settings the Mac app has, and a queue of cavity searches. Link the Mac
app to it, and the two are one Workspace: an agent on the server opens a file, and the Mac shows it; you split or
turn something on the Mac, and the server's Workspace changes too. What the design asks for is in
`spec/desktop/cloud-link.md`.

```bash
cavitas link myserver          # on the Mac: join the app's Workspace to myserver's cloud cavitas
cavitas sessions             # what is linked, and what each cloud holds
cavitas link --off myserver    # end it
```

Or open the **Cloud** app in a pane's panel (it shows only in the Mac app). Nothing happens until you press:

1. **Set up a cloud**: a name (`myserver`), the server's address (`192.0.2.10`), your user, a port if it is not 22,
   and the SSH key that logs in without a password (**Choose…**). Leave the address empty to use a host of that name
   from your `~/.ssh/config`. **Save** keeps it on the Mac (`~/.config/cavitas/clouds.json`); the app writes it for
   ssh as `~/.config/cavitas/clouds.ssh_config`, so `cavitas link myserver` uses it too.
2. **Test** checks it, or **Link** checks it and links:

| Step | Passes when | When it fails, it tells you to |
|---|---|---|
| Reach myserver over SSH | `ssh myserver` works with no password | name the host in `~/.ssh/config` or type `user@address`; accept the host key with `ssh myserver` once in Terminal; set up a key so `ssh myserver true` asks for nothing; or check your network or VPN |
| Cloud cavitas on myserver | the service is running there | start it on the server with `~/cavitas/web/scripts/cloud-up.sh` (and add the crontab lines below) |
| Link this window | the link is up | press Check again; the reason shown is ssh's own |

When the first two pass, press Link. The linked card shows what the cloud holds (its tabs, the Macs linked to it, its
jobs), what is shared and what stays on the Mac, Unlink, and the latest changes across the link with who made each.

**Settings** on a cloud opens the server's own settings (its `~/.config/cavitas/cloud.json`): where its cavity
jobs run (None, an SSH node, PBS, your own submit command, or the server itself for small work) with that runner's
options, and the Python and cavitas checkout the jobs use. Save writes the file on the server; **Restart cloud
cavitas** makes it read it now, and a linked window links again by itself.

The host is a name in your SSH configuration (`~/.ssh/config`), such as `myserver`, or `user@address`. The app opens
one SSH connection and forwards the cloud's socket to a socket file on the Mac; nothing listens on a network port on
either machine. The check is one SSH call that reads no secret and changes nothing.

## On the server

The service is started by your crontab and kept up by it:

```bash
# crontab -l
@reboot     /usr/bin/flock -n /tmp/cavitas-cloud-$USER.lock ~/cavitas/web/scripts/cloud-up.sh
*/5 * * * * /usr/bin/flock -n /tmp/cavitas-cloud-$USER.lock ~/cavitas/web/scripts/cloud-up.sh
```

`cloud-up.sh` starts it when it is not running and builds it first if the checkout has no build
(`cd web && pnpm build:cloud`). It logs to `~/.cache/cavitas/cloud/<host>.log` and keeps the Workspace in
`~/.cache/cavitas/cloud/<host>.json`, so a restart loses nothing. `cavitas sessions` on the server, with no app
there, asks it directly.

## What stays in step

- Tabs opened or closed, the strip, splits, the frame mode (Leading or Normalize) and the links.
- Each tab's settings that belong to the scene (colours, radii, labels, cuts…), under their Python names. An agent on
  either side may use any name of a setting (`background`, `background_color`); each is checked where it arrives and a
  setting no side knows, or a value of the wrong kind, is refused by name with nothing applied. Settings that belong
  to the machine (appearance, window, drawing backend, density) stay where they are.
- Each tab's frame and camera. A drag is drawn at full speed where it happens; the other side follows four times a
  second and lands exactly where it ended.
- When both sides change the same thing, the newest change wins.
- A file opened on the server is copied to the Mac once, into a folder named by its content hash, and read by the
  app's own readers; opening it again, or reconnecting, copies nothing.
- A file opened from the Mac stays on the Mac. Its tab is in the shared Workspace, under the file's path on the Mac,
  so an agent on the server sees it, and can copy it to the server when it needs it:

  ```bash
  cavitas call tab.pull '{"pane": "app:my-mac:4121#1"}'
  # {"pane": "app:my-mac:4121#1", "path": "~/.cache/cavitas/cloud/pulled/<hash>/ALF.cif", "hash": "<hash>"}
  ```

  The Mac sends only the file of one of its own tabs, and only while it is linked; the server checks it against its
  hash and keeps it under that hash, so asking again copies nothing.
- Not shared: the window's size and place, and light or dark.

## Driving it from the server

On the server, where no app runs, the app's verbs go to cloud cavitas, and a linked Mac shows what they do:

```bash
cavitas open /path/to/ALF.cif        # a tab on the cloud, pulled to every linked Mac
cavitas split cloud:myserver#1 right   # a copy beside the pane open printed
cavitas sessions                     # what the cloud holds and who is linked
```

A notebook's view joins the same way. In the notebook, `view.open_link()` serves the view and gives its address;
open that address on the server and the linked Mac draws the view, with no tunnel and no browser:

```bash
cavitas open http://127.0.0.1:8766/cavitas-0a1b2c3d4e/
```

The cloud reads only that view's scene, on its own machine, and only while the view is one of its tabs.

## Cavity searches

The service queues cavity searches and hands each to the runner you choose; it never runs one on the login node.
Choose one in `~/.config/cavitas/cloud.json` on the server:

```json
{"runner": "ssh", "ssh": {"host": "gpu-node", "concurrency": 2, "python": "/home/me/venv/bin/python"},
 "pythonpath": "/home/me/cavitas"}
```

| Runner | Runs a job | Settings |
|---|---|---|
| `ssh` | on a node reached by `ssh HOST`, such as a held GPU node | `host`, `concurrency` (default 2), `python` |
| `pbs` | through `qsub`, one PBS job each | `queue`, `select`, `walltime`, `concurrency` (default 8), `python` |
| `local` | on the service's own machine; small work only | `concurrency` (default 1) |
| `command` | through a submit command of your own, for any scheduler | `submit`, `cancel`, `concurrency` (default 1), `python` |

Until a runner is chosen, a job is refused with the line to add.

With `command`, cavitas writes each job as a script, `job.sh` in the job's folder, which runs the search and writes
its exit code to `exit-code` beside it. Your `submit` command gets `{script}` and `{dir}` filled in, runs the script
wherever you choose, and prints a handle; `cancel` gets that handle as `{id}`. cavitas waits for `exit-code`.

```json
{"runner": "command",
 "command": {"submit": ["/home/me/bin/my-submit", "{script}"], "cancel": ["/home/me/bin/my-cancel", "{id}"],
             "concurrency": 4}}
```

A job is the cavity component's own command, `python -m cavitas.cavity FILE --probe P --out DIR`. It runs by
priority, as many at once as the runner allows, is tried again once if it fails, and can be cancelled. A job is
known by its inputs' hashes, its parameters and the cavitas version, so the same search asked again is answered from
the result already made. A search asked for a tab puts its result on that tab, for every linked Mac.
