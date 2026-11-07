"""The rigid guest, and where it fits.

The molecule and its trial orientations in :mod:`geometry`, the pose search in
:mod:`insertion`, and the clearance bound that keeps that search cheap in
:mod:`pose_search`. :mod:`occupancy` covers the other way a guest gets into a
structure — already in the file when it arrived — and gives it the same cavity
label and the same six numbers a placed one has. :mod:`loading` runs the same
sequential fill once and reports every loading along it.

The kinetic diameters that size a search to a guest live
in :mod:`cavitas.radii`, which cavity detection reads as well, and are
re-exported here.
"""

# Nothing loads until a name is asked for: a module that needs only the guest's geometry (the studio's contacts)
# does not pay for the pose search, the cavity analysis and topology behind the rest (spec/library/components.md).
_LAZY = {
    'Guest': ('geometry', 'Guest'),
    'euler_angles': ('geometry', 'euler_angles'),
    'rotation_from_angles': ('geometry', 'rotation_from_angles'),
    'SIGMA_SCALE': ('insertion', 'SIGMA_SCALE'),
    'InsertionResult': ('insertion', 'InsertionResult'),
    'MultiInsertionResult': ('insertion', 'MultiInsertionResult'),
    'SearchResolution': ('insertion', 'SearchResolution'),
    'insert_guest': ('insertion', 'insert_guest'),
    'Loading': ('loading', 'Loading'),
    'loading_series': ('loading', 'loading_series'),
    'measure_guest': ('measure', 'measure_guest'),
    'ExistingGuest': ('occupancy', 'ExistingGuest'),
    'adjust_guest': ('occupancy', 'adjust_guest'),
    'find_existing_guests': ('occupancy', 'find_existing_guests'),
    'KINETIC_DIAMETERS': ('.radii', 'KINETIC_DIAMETERS'),
    'guest_probe_radius': ('.radii', 'guest_probe_radius'),
}

__all__ = [
    "ExistingGuest",
    "Guest",
    "InsertionResult",
    "KINETIC_DIAMETERS",
    "Loading",
    "MultiInsertionResult",
    "SIGMA_SCALE",
    "SearchResolution",
    "adjust_guest",
    "euler_angles",
    "find_existing_guests",
    "guest_probe_radius",
    "insert_guest",
    "loading_series",
    "measure_guest",
    "rotation_from_angles",
]



def __getattr__(name):
    if name in _LAZY:
        import importlib

        module, attribute = _LAZY[name]
        value = getattr(importlib.import_module(f".{module}", __name__), attribute)
        globals()[name] = value
        return value
    raise AttributeError(f"module 'cavitas.guest' has no attribute {name!r}")


def __dir__():
    return sorted(set(globals()) | set(_LAZY))
