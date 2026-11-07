"""One module per plate: the numbers it asserts, the figures, and the rules applied.

Each exposes ``NAME``, ``COLUMNS``, ``keys(by)`` and ``build(data, presentation)``,
and returns the same four things: the long-format rows that become the CSV beside the
plate, the ``*_rule`` strings naming every methodological decision, the totals the
plate asserts, and the figures themselves.

**Every composite also writes each panel standalone.** It is why no drawing function
sets a title of its own: a panel lifted onto a slide is the same cell it came from,
titled by whoever arranges it.

**No claim.** A plate's sidecar records the rules that were applied and the totals
that were counted. What the numbers show is the reader's finding about their own
data, and a package that wrote it down would be writing somebody's methods section.
"""
