"""One curve per series, over the quantity itself.

Every quantity these plates carry is a distance in ångströms: a margin, a closest
contact, a free radius. None of them spans a decade and one of them is signed, so the
density is taken on the values as they are. There is no logarithmic path here and no
code that could make one -- the module it was ported from needed one, and carrying
the machinery for an axis nothing here can use is how a figure eventually draws a
signed quantity on a log axis and drops its negative half.

**The estimator is a Gaussian kernel density at ``scipy.stats.gaussian_kde``'s own
Scott bandwidth, evaluated by binning and one convolution.** Which is the same curve
``gaussian_kde`` draws -- the suite asserts they agree to within 0.1 % of the peak on
every series a store produces -- reached the way every general statistics package
reaches it, because the direct sum costs one kernel evaluation per sample per output
point and a per-pose quantity over a corpus is tens of thousands of samples against
four hundred output points.

Nothing is sampled, thinned or clipped: every value in the series is in the estimate,
which is what the plate's own rule string says.
"""

from __future__ import annotations

import numpy as np

from .. import style

WIDTH = 1.4
#: How many points the curve is evaluated at across the drawn window.
RESOLUTION = 400
#: How finely the samples are binned before the kernel is applied. The binning is the
#: whole of the approximation, and this many bins hold it to about one part in ten
#: thousand of the peak -- a thousandth of a line width.
BINS = 4096
#: How far the kernel is evaluated, in bandwidths. A Gaussian is 3e-4 of its peak at
#: four, so truncating there costs less than the binning does and keeps the
#: convolution short.
REACH = 4.0


def estimable(values) -> bool:
    """Whether a series has any spread for a density to be taken of.

    A series whose values are all the same is a point mass. Its kernel bandwidth is
    zero and the estimator raises rather than returning a spike, which is the right
    answer: there is no shape to draw. The caller leaves the curve off and counts it,
    and the quantile strip beside it still says everything there is to say.
    """
    return values.size > 1 and float(values.std(ddof=1)) > 0.0


def estimate(values, cells):
    """The kernel density of ``values`` at ``cells``, in the unit of the values.

    ``scipy`` supplies the bandwidth rather than this module re-deriving it: Scott's
    rule is a definition that belongs to whoever maintains the estimator, and a copy
    of it here would be a second definition to keep in step.
    """
    from scipy.signal import fftconvolve
    from scipy.stats import gaussian_kde

    width = gaussian_kde(values).factor * values.std(ddof=1)
    edges = np.linspace(min(values.min(), cells[0]) - REACH * width,
                        max(values.max(), cells[-1]) + REACH * width, BINS + 1)
    step = edges[1] - edges[0]
    mass, _ = np.histogram(values, edges)
    span = int(np.ceil(REACH * width / step))
    offsets = np.arange(-span, span + 1) * step
    kernel = np.exp(-0.5 * (offsets / width) ** 2) / (width * np.sqrt(2 * np.pi))
    smooth = fftconvolve(mass / values.size, kernel, mode="same")
    return np.interp(cells, 0.5 * (edges[:-1] + edges[1:]), smooth)


def grid(pooled, window) -> np.ndarray:
    """The grid a panel's curves share, from a percentile window of the pooled values.

    The window, not the extremes: one pose far from the rest would otherwise set the
    axis and compress every curve into a spike. The density is still estimated from
    every value, so what runs off the edge is the drawing and not the estimate.
    """
    low, high = np.percentile(pooled, window)
    if high <= low:
        high = low + 1e-9
    return np.linspace(low, high, RESOLUTION)


def draw(ax, series, cells, width: float = WIDTH) -> None:
    """One line per series. ``series`` is ``(values, colour, dash)``; ``cells`` the grid.

    ``width`` is the line weight in points and defaults to the measured value of the
    plates this style is read from.
    """
    for values, colour, dash in series:
        ax.plot(cells, estimate(values, cells), color=colour, linewidth=width,
                linestyle=dash, zorder=3)
    ax.set_xlim(cells[0], cells[-1])
    ax.set_ylim(0, None)
    style.finish(ax)
