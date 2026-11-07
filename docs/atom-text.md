# Text on atoms

A site index, a letter or a symbol printed on each chosen atom:

```python
import cavitas

band = cavitas.Trajectory.read("band.extxyz")
cavitas.save_frames(band, "figure", frames=[12], atom_text="H")          # each H, its site index
cavitas.save_frames(band, "figure", frames=[12], atom_text={44: "a", 80: "$\alpha$", 83: "β"})
```

Every character is near-black inside a white border, so it reads on any atom,
bond, arrow or background behind it. An atom covered by another is printed all
the same.

## Choosing atoms and text

```python
atom_text=True                                  # every atom drawn, its site index (0-based)
atom_text="O"                                   # an element or a part name, their indices
atom_text=[20, 21, 22]                          # those sites, their indices
atom_text={20: "a", 21: "b", 22: "$\alpha$"}    # those sites, that text
atom_text={"sites": "H", "start": 1}            # indices counted from 1, as VESTA and a POSCAR do
atom_text=[{"sites": "H"}, {"sites": {40: "Zn1"}, "size": 10}]   # one spec each
```

Text may be letters, symbols, numbers, or `$...$` math as in [labels.md](labels.md).

## Options

| Key | Default | What it does |
|---|---|---|
| `sites` | `True` | which atoms, or `{site: text}` |
| `start` | `0` | added to every site index (not to text you give) |
| `size` | `None` | type size in CSS pixels; `None` is the largest that fits every chosen atom, 7 to 12 px |
| `color` | `None` | the ink; `None` is near-black, inside its white border |
| `halo` | `"#ffffff"` | the border's colour; `None` for no border |
| `halo_width` | `0.16` em | how far the border reaches beyond the glyphs, CSS pixels |

A `\n` sets the text in lines, each centred, the block centred on the atom: `atom_text={0: "a\nb"}`.

Text sits on the atom's centre. On an atom carrying a motion dot or cross
(`arrows=`), it stands just outside the symbol's ring, at its lower right.
It is printed after arrows and labels, on top of them.

`window.cavitas.atomText("painted")` gives each text the last saved picture
printed: site, text, centre and size in the page's CSS pixels. The text is drawn on
the live canvas too, on each atom, following it as the view turns
(`window.cavitas.shownText()`); `save_trace` refuses it.
