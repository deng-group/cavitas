"""Names the package root exports, for type checkers and editors; `__init__.py` loads each on first use."""

__version__: str

from .batch import BatchCavity, BatchRow, format_table, scan_directory
from .bonding import BONDING_SCHEMA, DEFAULT as DEFAULT_BONDING, Bonding
from .cavity import (
    Cavity,
    CavityAnalysis,
    CavitySearchSettings,
    ConfigurationSet,
    DiscardedConfiguration,
    GuestConfiguration,
    GuestPlacement,
    SymmetryOperation,
    active_directions,
    analyze_cavities,
    ascent_score,
    distinct_guest_configurations,
    ToleranceRow,
    find_cavities,
    group_cavities_by_symmetry,
    is_local_maximum,
    scan_tolerances,
)
from .figures import Description, Presentation, Scanned, describe, draw_tolerances
from .files import LoadedStructure, load_structure
from .guest import (
    SIGMA_SCALE,
    ExistingGuest,
    Guest,
    InsertionResult,
    KINETIC_DIAMETERS,
    Loading,
    MultiInsertionResult,
    SearchResolution,
    adjust_guest,
    euler_angles,
    find_existing_guests,
    guest_probe_radius,
    insert_guest,
    loading_series,
    measure_guest,
    rotation_from_angles,
)
from .hydrogen import (
    HydrogenPlacementWarning,
    HydrogenReport,
    REFERENCE_DISTANCES,
    check_hydrogen_positions,
    normalise_hydrogens,
)
from .queries import SearchQueue, set_searches
from .recipe import RECIPE_VERSION, Placement, Recipe, build_recipe, replay_recipe
from .show import show
from .topology import find_guest_molecules
from .volume import Density
from .studio import (
    Properties,
    box_cuts,
    embed_features,
    covering,
    quiet_box,
    Split,
    Trajectory,
    View,
    band_body,
    check_capture,
    band_poses,
    read_band,
    save_axes,
    save_frames,
    save_movie,
    save_trace,
    snap_camera,
    stills,
    trace_band,
)

from . import agent as agent, cavity as cavity, features as features, settings as settings, shapes as shapes, studio as studio
