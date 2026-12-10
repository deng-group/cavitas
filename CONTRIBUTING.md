# Contributing to cavitas

Bug reports, feature requests and pull requests are welcome.

## Reporting a bug

Open an issue with:

- what you did: the code or the clicks, and the structure or run file if you can share it (a small CIF or a few frames is enough);
- what happened, with the full error or a screenshot;
- what you expected;
- your cavitas version (`python -c "import cavitas; print(cavitas.__version__)"`), Python version, operating system and browser.

Questions and ideas that are not bugs go to [Discussions](https://github.com/deng-group/cavitas/discussions).

## Working on the code

```bash
git clone https://github.com/deng-group/cavitas
cd cavitas
pip install -e ".[viewer,widget,figures,test,volume,export]"
python -m pytest -m "not slow and not heavy" -n auto
```

The viewer is TypeScript in `web/`; its built pages are committed under `cavitas/studio/assets/`, so a change in `web/src` is rebuilt and committed with it:

```bash
cd web
pnpm install --frozen-lockfile
pnpm run typecheck
pnpm run test
pnpm build
```

The Rust readers and the macOS app are in `rust/` and `desktop/`; [docs/desktop.md](docs/desktop.md) builds the app.

## Pull requests

- One change per pull request, with a sentence on what it changes for a user.
- Behaviour is decided in `spec/`: a change of behaviour updates the spec it touches.
- New behaviour comes with a test; CI runs the quick Python tests on Python 3.11 to 3.14 and the web tests.
- Every public name is documented in `docs/` (`tests/test_docs_coverage.py` checks it).

By contributing you agree that your contribution is licensed under the Apache License 2.0.
