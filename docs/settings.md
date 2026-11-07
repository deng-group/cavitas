# Settings: one declaration, read everywhere

Every setting the viewer has — sphere size, fog, cavity colours, the repeat, the panel's width — is declared once, in
`web/src/settings/`. The panel, Python, the agents, the Mac app and the cloud link all read that one declaration, so a
setting means the same thing wherever it is set.

```python
from cavitas import settings

settings.travels("atomScale")      # True: it moves with the scene to a linked machine
settings.travels("panelWidth")     # False: it stays with the machine it is set on
settings.check({"atomScale": 0.7}).values
# {'atomScale': 0.7}
```

## Where a setting lives

Each setting answers two questions in its declaration.

- **Scope** — what this machine does with it: `figure` (a property of one picture, never remembered), `opening`
  (remembered, taken by a viewer as it opens) or `live` (remembered and pushed to every open viewer).
- **Place** — what happens across the cloud link: `scene` (synced with the pane: colours, radii, labels, cuts, the
  repeat), `workspace` (synced with the Workspace: `syncSettings`) or `machine` (kept by the machine it is on: the
  panel and window, scrolling and trackpad behaviour, `rememberSettings`, `findCavitiesOnOpen`, `cavityAccuracy`).
  An M1 laptop and a GPU node do not want the same speed settings, so those never cross.

```python
settings.scope("repeat"), settings.place("repeat")         # ('figure', 'scene')
settings.place("ctrlScroll")                               # 'machine'
settings.travelling_keys()[:3]                             # ['repeat', 'window', 'cut']
settings.python_name("imageMargin")                        # 'margin', the cavitas.View keyword
settings.defaults()["fog"]                                 # 1
```

## Checking a change

A change arriving from any door — the panel, Python, an agent, a remembered record or the link — is checked field by
field against the declaration. Either every value fits and all of them apply, or the whole change is refused, each bad
key named with the reason. Nothing is applied in part.

```python
checked = settings.check({"atomScale": 0.7, "rendering": "glossy", "cavityTopk": 3}, "agent")
checked.ok                    # False
[str(r) for r in checked.refused]
# ["rendering: expected one of 'shaded', 'soft', 'matte', not 'glossy'", 'cavityTopk: not a setting']
checked.raise_if_refused()    # raises settings.SettingsRefused with the same words
```

A key this build does not know is refused from a hand, Python or an agent (a misspelling should be heard). From the
link or a remembered record it is kept apart in `checked.unknown`, because another version of cavitas wrote it.

## Who changed what

`settings.Ledger` keeps, for every setting, its value, who set it (the side, and the person or the agent by name) and
when, on a hybrid logical clock shared with the viewer. Two changes to one setting resolve by the newer one, the same
way on every machine.

```python
mac = settings.Ledger("mac-1")
cloud = settings.Ledger("server")
change = cloud.set({"atomScale": 0.9, "panelWidth": 500}, side="server", who="agent-1", door="agent")
report = mac.receive(change)
report.applied                # {'atomScale': 0.9}
[str(r) for r in report.not_applied]
# ['panelWidth: stays with the machine it is set on']
mac.why("atomScale")["record"]["by"]
# 'agent-1 on server'
```

A key one side does not know is kept, passed on in `outgoing()`, and named in `not_applied`.

## The same in TypeScript and Rust

The viewer's side is `web/src/settings/index.ts` (`check`, `SettingsLedger`, `travels`, `TRAVELLING_KEYS`); the
Rust side is the `cavitas-settings` crate (`Declaration::builtin()`, `check`, `travels`, `newest`). All three read
the declaration the build writes as `cavitas/studio/assets/settings.schema.json`.

## Adding a setting

Two steps, as before: declare it in `web/src/settings/schema-*.ts` with its scope and place
(`live.scene(z.number().default(1))`, `opening.machine(...)`), and give it a control in the panel. A key without a
place does not compile.
