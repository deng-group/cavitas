"""Camera specialization preserves the analytic picture on static and packed general structures."""
from pathlib import Path
import shutil
import subprocess

import pytest
import cavitas
from test_viewer_frame_memory import Moving


@pytest.mark.slow
@pytest.mark.skipif(not shutil.which("node"), reason="node is not installed")
@pytest.mark.parametrize("disordered", [False, True], ids=["dense-triclinic", "disordered"])
@pytest.mark.parametrize("moving", [False, True], ids=["static", "packed"])
def test_camera_specific_points_kernels_preserve_the_picture(disordered, moving, chromium, monkeypatch):
    from cavitas.studio import stream_serving, stream_whole, streams

    for module in (stream_serving, stream_whole, streams):
        monkeypatch.setattr(module, "WHOLE_FROM_SITES", 0)
    run = Moving(disordered)
    scene = cavitas.Trajectory(run.structure, run, stream=True) if moving else run.structure
    view = cavitas.View(scene, cavities=[])
    view.serve()
    try:
        web = Path(cavitas.__file__).resolve().parents[1] / "web"
        result = subprocess.run(["node", "scripts/points-kernel.test.mjs", view.url, "moving" if moving else "static"],
                                cwd=web, capture_output=True, text=True, timeout=600)
        print(result.stdout)
        assert result.returncode == 0, result.stdout + result.stderr
    finally:
        view.stop()
