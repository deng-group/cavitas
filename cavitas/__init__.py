"""Find periodic cavities and place rigid guest molecules in them."""

#: Stamped into every emitted record, because the code -- not only the settings
#: -- decides the geometry: the refine tolerances and the stationarity bound
#: live in this package, so a record that names its settings and not its
#: version cannot be reproduced. ``pyproject.toml`` reads this value, so there
#: is one place to change it.
__version__ = "0.4.2"

# The root loads nothing until a name is asked for (user, 2026-11-04: "performance and speed is top priority ...
# launching speed is also very important"), as scipy and scikit-image do (SPEC 1): `import cavitas.cavity.engine`
# then costs the engine alone, and `import cavitas` costs nothing. `__init__.pyi` lists the same names for editors and
# type checkers. Each entry is a public name and the module, relative to this package, that defines it.
_LAZY = {
    'BatchCavity': ('batch', 'BatchCavity'),
    'BatchRow': ('batch', 'BatchRow'),
    'format_table': ('batch', 'format_table'),
    'scan_directory': ('batch', 'scan_directory'),
    'BONDING_SCHEMA': ('bonding', 'BONDING_SCHEMA'),
    'DEFAULT_BONDING': ('bonding', 'DEFAULT'),
    'Bonding': ('bonding', 'Bonding'),
    'Cavity': ('cavity', 'Cavity'),
    'CavityAnalysis': ('cavity', 'CavityAnalysis'),
    'CavitySearchSettings': ('cavity', 'CavitySearchSettings'),
    'ConfigurationSet': ('cavity', 'ConfigurationSet'),
    'DiscardedConfiguration': ('cavity', 'DiscardedConfiguration'),
    'GuestConfiguration': ('cavity', 'GuestConfiguration'),
    'GuestPlacement': ('cavity', 'GuestPlacement'),
    'SymmetryOperation': ('cavity', 'SymmetryOperation'),
    'active_directions': ('cavity', 'active_directions'),
    'analyze_cavities': ('cavity', 'analyze_cavities'),
    'ascent_score': ('cavity', 'ascent_score'),
    'distinct_guest_configurations': ('cavity', 'distinct_guest_configurations'),
    'ToleranceRow': ('cavity', 'ToleranceRow'),
    'find_cavities': ('cavity', 'find_cavities'),
    'group_cavities_by_symmetry': ('cavity', 'group_cavities_by_symmetry'),
    'is_local_maximum': ('cavity', 'is_local_maximum'),
    'scan_tolerances': ('cavity', 'scan_tolerances'),
    'Description': ('figures', 'Description'),
    'Presentation': ('figures', 'Presentation'),
    'Scanned': ('figures', 'Scanned'),
    'describe': ('figures', 'describe'),
    'draw_tolerances': ('figures', 'draw_tolerances'),
    'LoadedStructure': ('files', 'LoadedStructure'),
    'load_structure': ('files', 'load_structure'),
    'SIGMA_SCALE': ('guest', 'SIGMA_SCALE'),
    'ExistingGuest': ('guest', 'ExistingGuest'),
    'Guest': ('guest', 'Guest'),
    'InsertionResult': ('guest', 'InsertionResult'),
    'KINETIC_DIAMETERS': ('guest', 'KINETIC_DIAMETERS'),
    'Loading': ('guest', 'Loading'),
    'MultiInsertionResult': ('guest', 'MultiInsertionResult'),
    'SearchResolution': ('guest', 'SearchResolution'),
    'adjust_guest': ('guest', 'adjust_guest'),
    'euler_angles': ('guest', 'euler_angles'),
    'find_existing_guests': ('guest', 'find_existing_guests'),
    'guest_probe_radius': ('guest', 'guest_probe_radius'),
    'insert_guest': ('guest', 'insert_guest'),
    'loading_series': ('guest', 'loading_series'),
    'measure_guest': ('guest', 'measure_guest'),
    'rotation_from_angles': ('guest', 'rotation_from_angles'),
    'HydrogenPlacementWarning': ('hydrogen', 'HydrogenPlacementWarning'),
    'HydrogenReport': ('hydrogen', 'HydrogenReport'),
    'REFERENCE_DISTANCES': ('hydrogen', 'REFERENCE_DISTANCES'),
    'check_hydrogen_positions': ('hydrogen', 'check_hydrogen_positions'),
    'normalise_hydrogens': ('hydrogen', 'normalise_hydrogens'),
    'SearchQueue': ('queries', 'SearchQueue'),
    'set_searches': ('queries', 'set_searches'),
    'RECIPE_VERSION': ('recipe', 'RECIPE_VERSION'),
    'Placement': ('recipe', 'Placement'),
    'Recipe': ('recipe', 'Recipe'),
    'build_recipe': ('recipe', 'build_recipe'),
    'replay_recipe': ('recipe', 'replay_recipe'),
    'find_guest_molecules': ('topology', 'find_guest_molecules'),
    'Density': ('volume', 'Density'),
    'Properties': ('studio', 'Properties'),
    'box_cuts': ('studio', 'box_cuts'),
    'embed_features': ('studio', 'embed_features'),
    'covering': ('studio', 'covering'),
    'quiet_box': ('studio', 'quiet_box'),
    'Split': ('studio', 'Split'),
    'Controls': ('studio', 'Controls'),
    'Trajectory': ('studio', 'Trajectory'),
    'View': ('studio', 'View'),
    'band_body': ('studio', 'band_body'),
    'check_capture': ('studio', 'check_capture'),
    'band_poses': ('studio', 'band_poses'),
    'read_band': ('studio', 'read_band'),
    'save_axes': ('studio', 'save_axes'),
    'save_frames': ('studio', 'save_frames'),
    'save_movie': ('studio', 'save_movie'),
    'save_trace': ('studio', 'save_trace'),
    'snap_camera': ('studio', 'snap_camera'),
    'stills': ('studio', 'stills'),
    'trace_band': ('studio', 'trace_band'),
}

__all__ = [
    "BatchCavity",
    "BatchRow",
    "BONDING_SCHEMA",
    "Bonding",
    "Cavity",
    "Density",
    "CavityAnalysis",
    "CavitySearchSettings",
    "DEFAULT_BONDING",
    "ConfigurationSet",
    "Description",
    "DiscardedConfiguration",
    "ExistingGuest",
    "Guest",
    "GuestConfiguration",
    "GuestPlacement",
    "HydrogenPlacementWarning",
    "HydrogenReport",
    "InsertionResult",
    "KINETIC_DIAMETERS",
    "LoadedStructure",
    "Loading",
    "MultiInsertionResult",
    "Placement",
    "Presentation",
    "Properties",
    "RECIPE_VERSION",
    "REFERENCE_DISTANCES",
    "Recipe",
    "SIGMA_SCALE",
    "Scanned",
    "SearchQueue",
    "SearchResolution",
    "SymmetryOperation",
    "ToleranceRow",
    "Split",
    "Controls",
    "Trajectory",
    "View",
    "active_directions",
    "adjust_guest",
    "analyze_cavities",
    "box_cuts",
    "covering",
    "embed_features",
    "ascent_score",
    "build_recipe",
    "check_hydrogen_positions",
    "describe",
    "distinct_guest_configurations",
    "draw_tolerances",
    "euler_angles",
    "find_cavities",
    "find_existing_guests",
    "find_guest_molecules",
    "format_table",
    "group_cavities_by_symmetry",
    "guest_probe_radius",
    "insert_guest",
    "is_local_maximum",
    "load_structure",
    "loading_series",
    "measure_guest",
    "normalise_hydrogens",
    "quiet_box",
    "replay_recipe",
    "rotation_from_angles",
    "save_axes",
    "save_frames",
    "save_movie",
    "save_trace",
    "check_capture",
    "stills",
    "trace_band",
    "read_band",
    "band_body",
    "band_poses",
    "snap_camera",
    "scan_directory",
    "scan_tolerances",
    "set_searches",
    "show",
]

# `show` is both a module and the function it defines, and importing the module sets the package's attribute to the
# module; bound here first, the name stays the function. The module imports nothing of cavitas.
from .show import show  # noqa: E402

_SUBPACKAGES = {"agent", "cavity", "studio", "guest", "figures", "export", "checks", "settings", "shapes", "features"}


def __getattr__(name):
    import importlib

    if name in _LAZY:
        module, attribute = _LAZY[name]
        value = getattr(importlib.import_module(f".{module}", __name__), attribute)
        globals()[name] = value
        return value
    if name in _SUBPACKAGES:
        return importlib.import_module(f".{name}", __name__)
    # `cavitas.viewer` is the studio component's retired name; reaching it imports the alias package, which warns once
    # (spec/library/components.md).
    if name == "viewer":
        return importlib.import_module(".viewer", __name__)
    raise AttributeError(f"module 'cavitas' has no attribute {name!r}")


def __dir__():
    return sorted(set(globals()) | set(_LAZY) | _SUBPACKAGES)
