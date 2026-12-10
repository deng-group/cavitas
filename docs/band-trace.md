# A band as one still

A NEB band is sampled far finer than a picture can show: 31 poses of one
molecule on one page is a smear. `trace_band` draws only the poses a reader can
tell apart. A pose is drawn again once the moving molecule has

- slid `shift` angstroms (default 1.2) from the last pose drawn, **or**
- turned `turn` degrees (default 35) on the spot.

Either is enough. They are never added, because a degree is not an angstrom.
Every pose is drawn at full strength, outlined, and painted over the one before
it, in the cell, looked at head-on.

## One call

```python
import cavitas

cavitas.trace_band("frames/neb_co2/neb_co2_sc_a", "trace/neb_co2_sc_a.png")

cavitas.trace_band(
    "frames/neb_co2/neb_co2_sc_a",
    "trace/neb_co2_sc_a.png",
    shift=1.2,
    turn=35,
    snap=True,                         # square the camera onto the nearest axis
    remember="trace/settings.json",    # keep this picture's settings
    title="CO2 through the window",
    axes=True,
    camera_angles=(90, 0, 90),
)
```

`source` is a directory of `00.cif, 01.cif, ...` images, or a list of files or
structures. Every figure keyword ([figures.md](figures.md)) and every viewer
setting passes through. It prints which frames it drew and returns
`(path, poses)`.

### The command line

```
cavitas trace frames/neb_co2/neb_co2_sc_a -o trace/neb_co2_sc_a.png \
    --shift 1.2 --turn 35 --axes bottom-left --title "CO2 through the window" \
    --remember trace/settings.json
```

`cavitas trace --help` lists every flag: `--shift`, `--turn`, `--no-snap`,
`--remember`, `--axes`, `--light RIGHT UP`, `--theme`, `--size` (`1280x960`,
`85mm`, `85mmx60mm`), `--dpi`, `--length-scale` (`2mm` with `--dpi`, or `40px`;
[figures.md](figures.md#one-scale-for-every-picture)), `--margin`, `--camera-angles X Y Z`,
`--camera-zoom`, `--outline`, `--ghost`, `--title`.

### `remember`: the same picture again

`remember="settings.json"` keeps each picture's settings under its file name
(`neb_co2_sc_a` for `neb_co2_sc_a.png`). What this call gives wins, then that
picture's stored entry, then the file's `default` entry, which applies to every
picture it holds. The result is written back, so running the same call again
with nothing given draws the same picture.

```json
{
  "default": {"theme": "print", "axes": true},
  "neb_co2_sc_a": {"camera_angles": [90.0, 0.0, 90.0], "shift": 1.5}
}
```

### `snap`

A view dragged by hand comes out of the panel as `(86.4, 1.4, 91.4)` — a
crooked `(90, 0, 90)` — and every band of a set would be crooked by a different
degree. `snap=True` (default) squares the camera onto the nearest of the 24
looks down an axis. `snap=False` (`--no-snap`) keeps the angles as given, for a
tilted view.

### When it refuses

More than 7 poses with each pose outlined (`outline="frame"`, the default) is
more outlines than the renderer holds. It is refused before anything is drawn,
with the fix: raise `shift` or `turn` to draw fewer poses, or pass
`outline="merged"` for one outline round the whole stack.

## Each step on its own

For stopping to look at one step, or changing one:

```python
frames = cavitas.read_band("frames/neb_co2/neb_co2_sc_a")   # -> FrameSet
body = cavitas.band_body(frames)                   # the molecule that travels
poses = cavitas.band_poses(frames, body, shift=1.2, turn=35)
angles = cavitas.snap_camera((86.4, 1.4, 91.4))    # -> (90.0, 0.0, 90.0)
layers = [pose for pose in poses if pose != frames.reference_index]
cavitas.save_trace(frames, "band.png", movers=body, keep=layers, layers=len(layers),
                   ghost=0.0, outline="frame", camera_angles=angles)
```

| Step | What it decides |
|---|---|
| `read_band(source, pattern="[0-9][0-9].cif")` | Reads the images in order as one sequence. |
| `band_body(frames, share=0.5)` | The molecule the poses are judged on: the guest if the frames name one, else the whole molecule holding the atom that travels furthest, else every atom travelling at least `share` of that furthest. Judging on everything that moves would average the guest with the framework hydrogens breathing behind it. |
| `band_poses(frames, body, shift, turn)` | The frames drawn. Both ends are always drawn; a last frame too close to the pose before it replaces that pose. The turn is a Kabsch fit that ignores a linear molecule's free spin, and a 4 degree turn is measured as 4 degrees. |
| `snap_camera(angles)` | The camera angles of the nearest look down an axis. |
| `save_trace(frames, path, movers=..., keep=..., layers=...)` | Draws the stack. `movers` names the stacked atoms outright; `threshold=` (angstroms) or `most=` (a count) choose them by travel instead. |
