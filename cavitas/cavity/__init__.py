"""Finding the empty space in a periodic framework: the cavity component (spec/library/components.md).

The engine in :mod:`engine` maps the empty space once and cuts it into cavities on demand (``cavity.from_ase``,
``cavity.Map``, ``cavity.cavities``, ``cavity.batch``); it imports nothing from the rest of cavitas.

Radical tessellation and refinement in :mod:`detection`, the simplex helpers
both backends share in :mod:`tessellation`, the first-order optimality test in
:mod:`stationarity`, and the
lockstep Nelder-Mead the refinement runs on in :mod:`optimize`. Reusable search
settings and results live in :mod:`analysis`.

:mod:`symmetry` and :mod:`configurations` sit on top of all of it: the space
group acting on cavity labels and on a guest's orientation, and the enumeration
that keeps one arrangement out of each class it identifies. :mod:`scan` sits on
top of those: what the symmetry tolerance does to the labels, measured over a
ladder of tolerances rather than asserted by a default.
"""

# Nothing loads until a name is asked for, so `import cavitas.cavity.engine` costs the engine alone (its own numpy and
# scipy), not the analysis, guests and pymatgen behind the rest of this package (spec/library/components.md).
_LAZY = {
    'Cavities': ('engine', 'Cavities'),
    'Map': ('engine', 'Map'),
    'Policy': ('engine', 'Policy'),
    'ase_frames': ('engine', 'ase_frames'),
    'batch': ('engine', 'batch'),
    'cavities': ('engine', 'cavities'),
    'from_ase': ('engine', 'from_ase'),
    'CavityAnalysis': ('analysis', 'CavityAnalysis'),
    'CavitySearchSettings': ('analysis', 'CavitySearchSettings'),
    'analyze_cavities': ('analysis', 'analyze_cavities'),
    'ConfigurationSet': ('configurations', 'ConfigurationSet'),
    'DiscardedConfiguration': ('configurations', 'DiscardedConfiguration'),
    'GuestConfiguration': ('configurations', 'GuestConfiguration'),
    'GuestPlacement': ('configurations', 'GuestPlacement'),
    'distinct_guest_configurations': ('configurations', 'distinct_guest_configurations'),
    'Cavity': ('detection', 'Cavity'),
    'find_cavities': ('detection', 'find_cavities'),
    'group_cavities_by_symmetry': ('detection', 'group_cavities_by_symmetry'),
    'PANEL_TOLERANCES': ('scan', 'PANEL_TOLERANCES'),
    'TOLERANCES': ('scan', 'TOLERANCES'),
    'ToleranceRow': ('scan', 'ToleranceRow'),
    'scan_structure': ('scan', 'scan_structure'),
    'grouping_ladder': ('scan', 'grouping_ladder'),
    'scan_tolerances': ('scan', 'scan_tolerances'),
    'stable_from': ('scan', 'stable_from'),
    'active_directions': ('stationarity', 'active_directions'),
    'ascent_score': ('stationarity', 'ascent_score'),
    'is_local_maximum': ('stationarity', 'is_local_maximum'),
    'SymmetryOperation': ('symmetry', 'SymmetryOperation'),
}

__all__ = [
    "Cavities",
    "Map",
    "Policy",
    "ase_frames",
    "batch",
    "cavities",
    "from_ase",
    "PANEL_TOLERANCES",
    "TOLERANCES",
    "Cavity",
    "CavityAnalysis",
    "CavitySearchSettings",
    "ConfigurationSet",
    "DiscardedConfiguration",
    "GuestConfiguration",
    "GuestPlacement",
    "SymmetryOperation",
    "ToleranceRow",
    "active_directions",
    "analyze_cavities",
    "ascent_score",
    "distinct_guest_configurations",
    "find_cavities",
    "group_cavities_by_symmetry",
    "is_local_maximum",
    "scan_structure",
    "grouping_ladder",
    "scan_tolerances",
    "stable_from",
]



def __getattr__(name):
    if name in _LAZY:
        import importlib

        module, attribute = _LAZY[name]
        value = getattr(importlib.import_module(f".{module}", __name__), attribute)
        globals()[name] = value
        return value
    raise AttributeError(f"module 'cavitas.cavity' has no attribute {name!r}")


def __dir__():
    return sorted(set(globals()) | set(_LAZY))
