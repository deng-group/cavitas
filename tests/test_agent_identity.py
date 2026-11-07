"""RunId and Selection as the agent channel speaks them (`spec/rust/columns.md`)."""

import hashlib
import os
import shutil

import numpy as np
import pytest

from cavitas.agent.identity import Selection, array_input, file_input, parse_selection, run_id


def test_the_same_file_under_two_names_is_one_run(tmp_path):
    first = tmp_path / "a.cif"
    first.write_bytes(b"data_x\n_cell_length_a 10\n")
    second = tmp_path / "renamed.cif"
    shutil.copy(first, second)
    assert run_id([file_input(first)]) == run_id([file_input(second)])


def test_one_changed_byte_is_a_new_run(tmp_path):
    path = tmp_path / "a.cif"
    path.write_bytes(b"data_x\n_cell_length_a 10\n")
    before = run_id([file_input(path)])
    path.write_bytes(b"data_x\n_cell_length_a 11\n")
    stat = path.stat()
    os.utime(path, ns=(stat.st_atime_ns, stat.st_mtime_ns + 1))
    assert run_id([file_input(path)]) != before


def test_the_run_id_is_the_spec_formula_over_file_digests(tmp_path):
    path = tmp_path / "a.xyz"
    path.write_bytes(b"1\n\nH 0 0 0\n")
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    expected = hashlib.sha256(f"cavitas-run/1\n{digest} {path.stat().st_size}\n".encode()).hexdigest()
    assert run_id([file_input(path)]) == expected


def test_an_array_is_hashed_after_its_dtype_and_shape_little_endian():
    array = np.arange(6, dtype=">f8").reshape(2, 3)
    header = b"<f8 2,3\n"
    expected = hashlib.sha256(header + np.ascontiguousarray(array, dtype="<f8").tobytes()).hexdigest()
    assert array_input(array) == (expected, len(header) + 48)


def test_a_selection_is_read_as_site_frame_and_image():
    assert parse_selection("12", "r", 4) == Selection("r", 4, 12, (0, 0, 0))
    assert parse_selection("12@3+1,0,-1", "r", 4) == Selection("r", 3, 12, (1, 0, -1))
    assert parse_selection("7+0,-1,0", "r", 2) == Selection("r", 2, 7, (0, -1, 0))
    with pytest.raises(ValueError, match="SITE\\[@FRAME\\]"):
        parse_selection("#12", "r", 0)


def test_a_selection_round_trips_through_json():
    atom = Selection("r", 1, 2, (0, 1, 0))
    assert Selection.from_json(atom.to_json()) == atom
