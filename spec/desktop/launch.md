# Desktop: the first picture first

An opening Workspace pane draws its complete reference frame, already in its document, before starting trajectory
fetches and background store fill. Once that first whole picture is ready, the stream serves playback as usual.

## Demand

- *(user, 2026-11-04: "performance and speed is top priority (million atom rendering fps for example, memory for
  example, and launching speed is also very important). pls consider how other project does it and we learn from
  them")*

## Behaviour

*(user, 2026-11-04, answering the three questions below "a a a", and: "from the start cavitas should be extra
efficient for its memories and what it renders. thus u can optimize stuff")*

- **The first picture is whole.** Opening a file reads the first frame, places it (components, whole molecules,
  the periodic context's envelope), finds its bonds and declined contacts, and only then draws, every atom with its
  bonds (`../rendering/full-view.md`). Nothing is drawn before its bonds. *(question 1: a)*
- **Polyhedra are built when shown,** in the app and in a live `View`. `showPolyhedra` turning on asks for them, built
  on the reference frame. A part named with `polyhedra=True` gets them at open. Every output that has no kernel behind
  it carries them whole: a written `.cavitas.json`, a `cavitas-static/1` folder, a popup, notebook HTML, a split page
  and a still. *(question 2: a)*
- **Selections wait for the run's identity.** The RunId (the digest of every input byte) and the check that the
  cell never changes run in the background. Until the RunId is known, a message that names atoms (`view.show`,
  `selection.get`, `selection.changed`, `signoff.record`) is refused, with "wait for the run's identity" as the fix.
  The cache is read and written only once the RunId is known. *(question 3: a)*
- **Columns, never a JSON object per site, in the native document.** JSON carries only what is small.
  The periodic context's tracks and per-site envelopes follow the same rule. Envelope coordinates keep their
  original double precision; equal high and low columns may share storage without changing any value.
- **The window opens at once, and everything loads behind it** *(user, 2026-11-06: "when the app opens i need the window to open instantly with no wait. All loading should be in background")*. The app shows each window the moment it is made, before its page has loaded, as the presentation says (`pop`, `quiet`, `hidden`): first the glass, then the tab strip as soon as the page's code has run, then the scene when it is drawn. Nothing waits on the page to show a window.

## The three questions, as they were put (2026-11-04)

1. Does the first picture wait for bonds, or may atoms come first? (a: it waits)
2. Are polyhedra built when shown, with saved and exported outputs still carrying them whole? (a: yes)
3. Until the RunId is known, is a Selection refused or carried under a provisional id? (a: refused)

## Mechanics (from review)

- **Placement before the first picture.** The first frame's placement (whole molecules, the nearest image to the
  reference frame) and the periodic context's envelope need topology and components, so these come before the first
  picture. Otherwise molecules would jump whole, and the framing would change, when they arrive.
- **Late pieces need the document's loading rule amended.** Pieces that arrive after the first picture amend
  `scene-document.md`'s loading rule, which today fetches every page first and stops on a failed one. The amendment
  names which layers may be late, what the page shows while they are missing, and what a failed late piece does.
- **Polyhedra, whenever they are built, use the reference frame** (`../rendering/trajectories.md`). A part named
  with `polyhedra=True` gets them at open: "off by default" is `showPolyhedra` alone.
- **The cell scan gates the stream format.** A first picture before the scan finishes commits to no fixed lattice. If
  the scan finds a changing cell, the session switches to per-frame documents, keeping the camera, as a changing-cell
  run opens today.
- **Columns, scoped.** The desktop's native document holds columns, as Python's already does from
  `RECORDS_FROM_SITES` (10,000 sites). Below that, Python's `View.document` keeps its records, an API the user
  specified.

## Never

- A thinned or approximate first picture: every atom the full view draws is drawn (`../rendering/full-view.md`).
- A RunId claimed before the bytes were hashed.

## Checks (proposed thresholds)

| Check | Threshold |
|---|---|
| shell visible after launch | ≤ 750 ms |
| first picture of a 1M-site, ≤ 100 MB file | ≤ 3 s |
| app process peak memory, same file | ≤ 1 GB |
| `import cavitas` | p95 ≤ 20 ms |

## Status

- 2026-11-04: confirmed by the user, not built. The Python kernel builds polyhedra the same way, and the desktop's
  oracle tests compare the two byte for byte, so lazy polyhedra change both sides together, with a "polyhedra not
  built" state named in `../rendering/scene-document.md`.
- 2026-11-04, step 1 of 6: the native document moves its large arrays in rather than serialising a second copy. The
  scene is identical.
- 2026-11-04, step 2 of 6: a packed scene's sites and bonds are built as typed columns and packed by the same block
  writers, to the same bytes (`pack::display_columns`, checked against the record path on an 11,232-site
  supercell).
- 2026-11-04, step 4 in the app: a packed scene opens with `polyhedraBuilt: false`, and the session builds the
  solids from the kept corners on the first `polyhedra.json` request. `document.json` and the
  static export carry them whole, and the page fetches them when `showPolyhedra` turns on
  (`web/src/state/lazy-polyhedra.ts`).
  - 2026-11-04, Python: a packed document solves its polyhedra when first read; written and copied documents carry them whole, byte for byte as before. The kernel
    answers `frames/<token>/polyhedra.json` as the app does. The served page and the notebook
    widget are sent none and ask when Show polyhedra turns on (`html-main.tsx`), checked in Chrome.
  - 2026-11-04: the reply is the packed block and the polyhedra are keyed apart from the framework.
- 2026-11-04, step 5: the RunId is hashed on a thread from the first moment and the open no longer waits for it;
  the cache is opened once it is known, and a cache whose layout does not match is refused with the fresh-cache
  remedy (said once, the store untouched) while the scene stays open. `view.show` and `selection.get` are refused
  with "wait for the run's identity" until it is known. XYZ rows are parsed and pages gzipped on rayon
  workers.
