"""A run's file as the app hands it to its cavity search."""
import numpy as np
from ase.io import read

from cavitas.feature import Run


def read_run(path):
    images = read(path, index=':')
    positions = np.stack([image.get_positions() for image in images])
    cells = np.stack([image.cell.array for image in images])
    return Run(str(path), 1, 0, images[0].get_chemical_symbols(), positions, cells)
