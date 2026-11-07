# Figure: a band at the poses a reader can tell apart

## Demand

- Integrate every feature of an earlier band-trace plotting script:
  the workflow built in as a shortcut, and each step available as its own
  option. *(user, 2026-09-30)*
- Python and the command line first; no trace panel in the viewer yet.
  *(user, 2026-09-30)*
- Very simple and easy to learn: keep every feature, make the interface
  simpler. *(user, 2026-09-30)* The shortcut takes four options of its own
  (`shift`, `turn`, `snap`, `remember`); everything else is a figure keyword or
  a viewer setting. A later addition keeps to this.
- By default the framework is drawn at about half its fitted size, with the
  title and the axis display at their current size; the axis display at the
  bottom left or right by default. *(user, 2026-09-30)*

## Behaviour

- `read_band(source)`: a directory of `NN.cif`, or a list of paths or
  structures, as one `FrameSet`.
- `band_body(frames)`: the guest if the frames name one, else the molecule
  holding the furthest-travelling atom, else the atoms travelling at least half
  as far. Travel is measured as `moving_sites` measures it.
- `band_poses(frames, body, shift=1.2, turn=35)`: the script's rule; the turn is
  an unconditional Kabsch angle (linear spin removed), not `fit_rigid`, which
  declines turns under 5 degrees.
- `snap_camera(angles)`: the nearest of the 24 looks down an axis, by rotation.
- `trace_band(source, path, shift, turn, snap, remember, **figure)`: the steps,
  then `save_trace(movers=body, keep=...)`, so the stacked atoms are exactly the
  body; draws every pose at full strength, outlined, orthographic, in its cell;
  refuses more than 7 outlined poses before drawing, naming the fix.
  `remember` is the script's `settings.json`: `default` < the entry named after
  the output file < this call, written back.
- `cavitas trace SOURCE -o OUT.png` with the same options as flags.
- `save_trace(movers=)` names the stacked atoms outright; a single still is
  cropped by the page, so the axis display stands beside the structure.
- On three real bands (`neb_co2_fec_bc_rot_trans_a`,
  `neb_c2h2_fec_fec_rot_trans_b`, `neb_h2o_fec_bc_rot_trans_a`) the body and the
  poses equal the script's.

## Where it lives

`cavitas/studio/band.py`, `cavitas/studio/trace.py` (`movers`),
`cavitas/__main__.py` (`trace`), `cavitas/studio/figure.py` (`PICTURE_ZOOM`).

## Checks

`tests/test_band.py`, `tests/test_figure.py`.
