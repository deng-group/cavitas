"""The commands the worker's tests ask for."""

import os
import time

import numpy as np

from cavitas.feature import command

print("printed while it is imported")


@command
def about(run, job, text=""):
    return {
        "values": {
            "run": run.id,
            "snapshot": run.snapshot,
            "frames": list(run.frames),
            "symbols": run.symbols,
            "shapes": [run.positions.shape, run.cells.shape],
            "text": text,
        },
    }


@command
def counted(run, job, to):
    print("printed while it runs")
    os.system("echo printed by a process it starts")
    for done in range(1, to + 1):
        time.sleep(0.06)
        job.progress(done, to)
    return {
        "arrays": {
            "count": np.arange(to),
        },
        "layers": {
            "path": {
                "points": run.positions[0],
            },
        },
    }


@command
def fails(run, job):
    raise ValueError("no water here")


@command
def slow(run, job):
    while True:
        job.check()
        time.sleep(0.01)


@command(name="named", feature="org.example.test")
def _another_name(run, job):
    return None
