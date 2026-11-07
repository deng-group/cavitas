# The cavitas mark

A square plate cut by a 3×3 grid of circles: a quarter circle at each corner, a
half on each edge and a whole hole in the middle. What is left is a plate with
eight short arms that end flat. The arms are 96 units wide and end with rounded
corners of radius 10, as if machined.

## Construction

On an 800-unit square, with the corners of the plate at the centres of the
outer circles:

| | units | of the pitch |
|---|---|---|
| circle pitch | 400 | 1 |
| circle radius | 152 | 0.38 |
| arm width (pitch − 2 × radius) | 96 | 0.24 |
| corner radius on each arm end | 10 | 0.025 |

`build.py` writes every file below from those four numbers. Change the
numbers there, not the SVGs.

## Files

| file | use |
|---|---|
| `cavitas-mark.svg` | the mark in graphite `#121417`, for light backgrounds |
| `cavitas-mark-white.svg` | white, for dark backgrounds and photos |
| `cavitas-mark-black.svg` | pure black, for print, engraving and laser cutting |
| `../icon.svg` | the app icon: the mark in steel white on a dark graphite tile, on Apple's macOS grid (1024 canvas, 824 tile, corner radius 185.4) |

## Colour

| name | hex | where |
|---|---|---|
| graphite | `#121417` | the mark on light backgrounds |
| steel white | `#F1F3F5` | the mark on the app icon |
| tile graphite | `#2B3036` → `#0B0D10` | the app icon's tile, top to bottom |

The mark is always one flat colour. Gradients, outlines and effects stay off it.

## Spacing and size

- Keep a clear space of one circle radius (19% of the mark's width) on every side.
- Smallest size: 16 px.

## Rebuilding the app icons

```sh
python desktop/brand/build.py
cd web && pnpm exec tauri icon ../desktop/icon.svg -o /tmp/cavitas-icons
```

Copy only the five files `tauri.conf.json` lists (`32x32.png`, `128x128.png`,
`128x128@2x.png`, `icon.icns`, `icon.ico`) into `rust/cavitas-desktop/icons/`.
The CLI also writes Windows Store, Android and iOS sizes; nothing uses them, so
they stay out of the tree.
