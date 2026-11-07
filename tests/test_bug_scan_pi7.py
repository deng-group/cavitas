"""Failing tests written for the pi-7 bug scan.

Each test here demonstrates one real defect found while scanning cavitas on
main. They are deliberately left failing: the scan's job is evidence, and the
fixes come as separate tasks.
"""

from __future__ import annotations

import numpy as np
import pytest

import cavitas.optimade as optimade


def _entry() -> dict:
    return {
        "id": "frame-0",
        "attributes": {
            optimade.field("guest_count"): 1,
            optimade.field("margin_min"): 0.4,
        },
    }


def test_to_label_rows_writes_the_tier_two_rows():
    """`to_label_rows` is the documented Tier-2 whole-file writer.

    It is a public function whose docstring promises a whole
    ``locator,name,value`` file; calling it with one entry must not raise. On
    main it raises ``NameError: name 'writer' is not defined`` because the csv
    writer was never created (cavitas/optimade.py:352).
    """
    text = optimade.to_label_rows([_entry()])
    body = [line for line in text.splitlines() if not line.startswith("#")]
    assert len(body) == 2
    assert body[0].startswith("frame-0,")
    assert len(body[0].split(",")) == len(optimade.LABEL_COLUMNS)


def test_label_rows_agree_with_the_export_store_writer():
    """The Tier-2 writer must agree with the per-row helper the store uses.

    ``export/store.py`` writes ``label_rows(entry)`` through its own csv
    writer, so ``to_label_rows`` must produce the same rows. This pins the
    intended behaviour of the broken function.
    """
    expected = [list(row) for row in optimade.label_rows(_entry())]
    text = optimade.to_label_rows([_entry()])
    body = [line for line in text.splitlines() if not line.startswith("#")]
    assert [line.split(",") for line in body] == expected
