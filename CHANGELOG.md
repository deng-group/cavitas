# Changelog

## 0.3.2 (2026-12-11)

- **Python 3.11 or newer**: the package no longer stops at 3.12; CI runs Python 3.11 to 3.14.
- **Safari draws with WebGL**: Safari's WebGPU, on by default since Safari 26, crashed cavitas tabs, so the viewer uses WebGL there; the macOS app keeps WebGPU.
- **Pass loops**: `loop_rest`, `loop_fade`, `loop_ease` and `loop_cycle` play a band as passes that fade in, rest, glide and fade out, cycling settings such as the cavity display between passes.
- **Panel beside the scene**: `panel_place=` opens the panel on a page (for example the band's energy plot), and the scene moves into the free space beside it.
- **Pictures at one physical scale**: `length_scale="2mm"` (or cm, in, pt, px) draws one ångström at that length in every picture.
- **Cavity colours**: `cavity_color_scale="plasma"`; regions are coloured by their own cavity's size.
- **Callouts**: labels on lines pointing at atoms, points or cavities, placed live as the view moves.
- **Sharper splits** on high-density screens, and `show_background=False` for transparent pictures and pages.
- Each published release carries unsigned Mac and Windows installers.

## 0.3.1 (2026-12-01)

- First release on PyPI: `pip install cavitas`.
- Edge arrows: at a cell edge the pointer is an arrow towards the next unit cell; dragging an outer edge repeats the cell that way.
- The 1.1 M-atom MD plays at the display's rate with every effect on; link groups move separate viewer pages together; viewer controls fade until hovered (`chrome_on_hover`).
- Board-ready exports that share one player, and a small sealed HTML embed (`View.embed`, `View.embed_parts`).
- `cavitas export` names the missing `export` extra instead of failing on an import.

## 0.3.0 (2026-11-07)

- Cavity regions, channels and their outline drawn on WebGPU; WebGL draws the same scenes.
- No seams between cells: a channel through a cell face has one closed surface, triclinic cells included.
- Smoother region surfaces, channel borders at the edge of the block and the cut plane, and less GPU memory.

## 0.2.0 (2026-11-07)

- Opens CIF (with symmetry), mmCIF, POSCAR/CONTCAR, XDATCAR, XYZ and extended XYZ, PDB, LAMMPS data and dump, ASE `.traj`, and XTC/DCD with a topology.
- The app's workspace: tabs, splits, one shared playhead and camera, each link switchable; NPT runs play with periodic context.
- Cavities as spheres, regions or channels, followed through a run's frames.
- Smooth motion for runs whose cell changes.
