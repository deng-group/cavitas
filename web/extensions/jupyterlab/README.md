# cavitas for JupyterLab

Double-clicking a `.cif`, `POSCAR*`, `.extxyz` or `XDATCAR*` file in JupyterLab's file browser opens a notebook
beside it, `<file>.cavitas.ipynb`, holding one cell, and runs it:

```python
import cavitas

cavitas.View("Al_0co2-1.cif")                          # a structure
cavitas.View(cavitas.Trajectory.read("run.extxyz"))    # a trajectory: .extxyz, XDATCAR
```

A notebook already at that name is opened and run as it is, never overwritten. The file itself is not read by the
browser, so a trajectory of any size opens the same way. The cell runs in the default Python kernel; when cavitas is
not installed there, the cell's error says so.

Requires JupyterLab 4.

## Building

From `web/`:

```bash
pnpm -C extensions/jupyterlab install
pnpm -C extensions/jupyterlab build:prod   # writes cavitas_jupyterlab/labextension
pnpm -C extensions/jupyterlab test:open    # double-clicks four sample files in a headless JupyterLab
```

`build:prod` needs `jupyter-builder` on PATH (`pip install jupyter-builder`). To use the build without installing a
package, put its output where JupyterLab looks for prebuilt extensions:

```bash
mkdir -p ~/.local/share/jupyter/labextensions
ln -s "$PWD/extensions/jupyterlab/cavitas_jupyterlab/labextension" ~/.local/share/jupyter/labextensions/cavitas-jupyterlab
```

`pip install ./extensions/jupyterlab` builds and installs it as the Python package `cavitas_jupyterlab`.
