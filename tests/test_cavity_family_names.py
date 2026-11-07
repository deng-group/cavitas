"""Cavity families are named as spreadsheet columns count, with no end (a 75,816-site run had more than 702)."""

from cavitas.cavity.engine.view import family_name


def test_family_names_run_past_two_letters():
    assert [family_name(i) for i in (0, 25, 26, 51, 52, 701, 702, 18278)] == [
        "A", "Z", "AA", "AZ", "BA", "ZZ", "AAA", "AAAA"]
    assert len({family_name(i) for i in range(20000)}) == 20000
