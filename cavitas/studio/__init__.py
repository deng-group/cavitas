"""Optional rendering, and the ways to put a scene in front of someone.

:mod:`web` hands the scene to an application that can change it — repeat the
lattice, recolour a cavity, move a guest, save the result — over the document
:mod:`document` serializes. It is the viewer and is exposed as :class:`View`.

:mod:`present` implements notebook, popup, and served delivery; :mod:`export`
writes model and structure formats; and :mod:`ppt_models` is the single-cell GLB
export for PowerPoint.

The panel also speaks back. :mod:`transport` is the channel it speaks over,
:mod:`structures` turns what it says into an object, and :mod:`contacts` is the
collision margin it shows while an angle is being typed.
"""

from .box import box_cuts, quiet_box
from .embed import embed_features
from .covers import covering
from .contacts import PanelContact, panel_margin
from .correspondence import SequenceCutWarning
from .document import build_scene_document
from .legend import cavity_legend_html
from .movie import save_axes, save_frames, save_movie
from .capture_check import check_capture
from .still_page import stills
from .properties import Properties
from .trace import save_trace, trace_document
from .band import band_body, band_poses, read_band, snap_camera, trace_band
from .structures import posed_structure
from .split import Split
from .link_group import Controls
from .trajectory import Trajectory
from .transport import PanelTransport
from .web import (
    View,
    scene_page,
)

__all__ = [
    "box_cuts",
    "embed_features",
    "covering",
    "quiet_box",
    "PanelContact",
    "PanelTransport",
    "Properties",
    "SequenceCutWarning",
    "Split",
    "Controls",
    "Trajectory",
    "View",
    "build_scene_document",
    "cavity_legend_html",
    "panel_margin",
    "posed_structure",
    "save_axes",
    "save_frames",
    "check_capture",
    "stills",
    "save_movie",
    "save_trace",
    "trace_document",
    "band_body",
    "band_poses",
    "read_band",
    "snap_camera",
    "trace_band",
    "scene_page",
]


def _supply_the_agent() -> None:
    """The agent channel never imports the studio; the studio hands it what it needs (spec/library/components.md)."""
    from ..agent import target
    from .serving import read_body, send_empty, send_json
    from .session import link_hub, session_token
    from .still_page import mark_fields
    from .web import settings_schema
    from .layer_binding import structural

    target.supply(View=View, settings_schema=settings_schema, mark_fields=mark_fields, stills=stills,
                  link_hub=link_hub, session_token=session_token, read_body=read_body, send_json=send_json,
                  send_empty=send_empty, layer_structure=structural)


_supply_the_agent()
