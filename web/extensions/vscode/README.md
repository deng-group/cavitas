# cavitas for VS Code

Opens `.cif`, `POSCAR*`, `.extxyz` and `XDATCAR*` files in a cavitas View, as the default editor for those names.
A `.extxyz` or `XDATCAR` file plays as a trajectory.

The View is built by your own Python: the interpreter the Python extension (`ms-python.python`) has selected for the
file runs `cavitas.View(path)` (or `cavitas.View(cavitas.Trajectory.read(path))`), serves it on a loopback port, and
the editor shows that page. Over Remote SSH the port is forwarded by VS Code.

When something is missing, the editor says which:

- the Python extension is not installed;
- no interpreter is selected;
- cavitas is not installed in the selected interpreter;
- anything else the interpreter printed before it stopped.

`cavitas.port` fixes the port (default `0`, any free port).

## Building

From `web/`:

```bash
pnpm -C extensions/vscode install
pnpm -C extensions/vscode package      # writes cavitas-vscode-<version>.vsix
code --install-extension extensions/vscode/cavitas-vscode-0.0.1.vsix
```

`pnpm -C extensions/vscode test` opens the sample files in a VS Code test instance and checks each one is served.
It downloads VS Code and the Python extension, and runs without a display (`--ozone-platform=headless`).
Set `CAVITAS_TEST_PYTHON` to an interpreter that has cavitas, and `CAVITAS_TEST_PORT` to the first of four free ports.
