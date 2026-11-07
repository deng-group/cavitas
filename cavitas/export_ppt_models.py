"""Compatibility import path for :mod:`cavitas.studio.ppt_models`.

``python -m cavitas.export_ppt_models`` keeps working through it.
"""

from .studio.ppt_models import PPT_CAVITY_ALPHA, export_ppt_model, main  # noqa: F401

if __name__ == "__main__":
    raise SystemExit(main())
