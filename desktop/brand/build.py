"""Write the cavitas logo set from its construction.

    python desktop/brand/build.py

The mark is a square plate whose edges run through the centres of a 3x3 grid of
circles, with those circles cut out: a quarter at each corner, a half on each
edge and a whole hole in the middle. Pitch P, circle radius R, so the arms
between circles are P - 2R wide and end flat at the plate's edge. The two corners
of each flat arm end are rounded with radius F, a circle tangent to both the edge
and the cut.

Writes the SVGs beside this file and desktop/icon.svg, which is the source the
Tauri CLI turns into rust/cavitas-desktop/icons/ (see README.md).
"""
import math
from pathlib import Path

P, R, F = 400, 152, 10          # mark is 2P = 800 units square; arms 96 wide
GRAPHITE = "#121417"                          # the mark on light backgrounds
STEEL_WHITE = "#F1F3F5"                       # the mark on the app icon
TILE_TOP, TILE_BOTTOM = "#2B3036", "#0B0D10"  # the app icon's graphite tile, top to bottom

HERE = Path(__file__).resolve().parent


def mark_path():
    s = 2 * P
    d = math.sqrt(R * R + 2 * R * F)    # from a circle's centre, along the edge, to where the edge leaves its fillet
    k = R / (R + F)
    # edges clockwise: origin, direction along the edge, inward normal
    edges = [((0, 0), (1, 0), (0, 1)), ((s, 0), (0, 1), (-1, 0)),
             ((s, s), (-1, 0), (0, -1)), ((0, s), (0, -1), (1, 0))]

    def at(o, u, v, a, b):
        return (o[0] + u[0] * a + v[0] * b, o[1] + u[1] * a + v[1] * b)

    def xy(q):
        return f"{q[0]:.2f} {q[1]:.2f}".replace(".00", "")

    segs = []
    for o, u, v in edges:
        for t0 in (0, P):               # each edge carries two arms, between the circles at t0 and t0 + P
            t1 = t0 + P
            c0, c1 = at(o, u, v, t0, 0), at(o, u, v, t1, 0)
            f0, f1 = at(o, u, v, t0 + d, F), at(o, u, v, t1 - d, F)
            p0 = (c0[0] + (f0[0] - c0[0]) * k, c0[1] + (f0[1] - c0[1]) * k)
            p1 = (c1[0] + (f1[0] - c1[0]) * k, c1[1] + (f1[1] - c1[1]) * k)
            segs.append(f"M {xy(p0)}" if not segs else f"A {R} {R} 0 0 0 {xy(p0)}")   # the cut
            segs.append(f"A {F} {F} 0 0 1 {xy(at(o, u, v, t0 + d, 0))}")               # rounded corner
            segs.append(f"L {xy(at(o, u, v, t1 - d, 0))}")                              # flat arm end
            segs.append(f"A {F} {F} 0 0 1 {xy(p1)}")                                    # rounded corner
    segs.append(f"A {R} {R} 0 0 0 {segs[0][2:]} Z")
    segs.append(f"M {P - R} {P} A {R} {R} 0 1 0 {P + R} {P} A {R} {R} 0 1 0 {P - R} {P} Z")
    return " ".join(segs)


def mark_svg(fill):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800" viewBox="0 0 800 800">\n'
            f'  <path fill="{fill}" fill-rule="evenodd" d="{mark_path()}"/>\n</svg>\n')


def app_icon_svg():
    # macOS app icon grid: 1024 canvas, 824 tile inset 100, corner radius 185.4.
    # The mark fills 60% of the tile.
    scale = 824 * 0.6 / 800
    off = 512 - 400 * scale
    return f'''<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <defs>
    <linearGradient id="tile" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="{TILE_TOP}"/>
      <stop offset="1" stop-color="{TILE_BOTTOM}"/>
    </linearGradient>
    <filter id="drop" x="-10%" y="-10%" width="120%" height="125%">
      <feDropShadow dx="0" dy="10" stdDeviation="12" flood-color="#000" flood-opacity="0.35"/>
    </filter>
  </defs>
  <rect x="100" y="100" width="824" height="824" rx="185.4" fill="url(#tile)" filter="url(#drop)"/>
  <rect x="101" y="101" width="822" height="822" rx="184.4" fill="none" stroke="#FFFFFF" stroke-opacity="0.14" stroke-width="2"/>
  <path transform="translate({off:.2f} {off:.2f}) scale({scale:.4f})" fill="{STEEL_WHITE}" fill-rule="evenodd" d="{mark_path()}"/>
</svg>
'''


if __name__ == "__main__":
    (HERE / "cavitas-mark.svg").write_text(mark_svg(GRAPHITE))
    (HERE / "cavitas-mark-white.svg").write_text(mark_svg("#FFFFFF"))
    (HERE / "cavitas-mark-black.svg").write_text(mark_svg("#000000"))
    (HERE.parent / "icon.svg").write_text(app_icon_svg())     # the app icon; Tauri's source
