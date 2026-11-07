# Figure: text printed on atoms

## Demand

- Numbers written onto atoms, beside the arrows and text labels. *(user,
  2026-10-05: "also, is it possible to write numbers onto atoms, consider add
  that on as well")*
- Not only numbers: letters or symbols too. *(user, 2026-10-05: "this may not
  be number, can be letter or symbols (for on atom printing)")* So the
  keyword is `atom_text=`, not `numbers=`.
- Printed whether or not the atom is covered, so what stands behind it varies,
  and its colour must read on that. *(user, 2026-10-05: "better the color of
  those based on their background, this includes the letter may display
  disregard covering thus the background is dynamic")*
- A white border as the one answer for every background. *(user, 2026-10-05:
  "a universal solution is to give them white border")*
- Python only and on pictures, as `arrows=` and `text=` are *(from code: the
  user chose "Python only" for labels the same day; not yet asked here)*. The
  pictures-only part is superseded: the text is drawn live too, centred on its
  atom (`live-text.md`, user 2026-11-04).

## Behaviour

- One keyword, `atom_text=`, on `View` and `save_frames`:
  - `True`: every atom drawn carries its site index, 0-based in the file's
    order, as the Selection tab and `parts=` count;
  - an element, a part name or a list of indices: those atoms, their indices;
  - `{20: "a", 21: "β", 22: "$\alpha$", 23: 7}` (integer keys): those atoms,
    that text; `$...$` read as the text labels read it, an integer as is, a
    float in its shortest form;
  - a dict of options, `sites` (any of the above) with `start`, `size`,
    `color`, `halo` (the border's colour, white by default, `None` for none)
    and `halo_width` (its reach in CSS px, 0.16 em by default); a list of such
    dicts is one each. A `\n` starts a new line, the block centred on the atom
    and its height shared among the lines when the size is fitted.

  A bad value is refused by name.
- `start` (0) is added to a site index: `start=1` numbers as VESTA and a
  POSCAR do. It does not touch text a caller gave.
- Text stands centred on its atom's drawn copy in the central cell, in the
  picture's face at weight 600, near-black (`color` sets the ink) inside a
  white border 0.16 em beyond the glyphs: it reads on any atom colour, a bond,
  an arrow or the ground, and on several at once.
- It is printed whether or not its atom is covered by another, and last, over
  the arrows and labels.
- One size for the texts of a spec: `size` px, or by default the largest that
  fits every chosen atom (width 1.6 and height 1.3 of its radius on screen),
  never above 12 px or below 7 px.
- An atom that carries a motion dot or cross has the symbol on it, so its text
  stands just outside the symbol's ring at the lower right, like an index.
- An atom not drawn in the central cell gets nothing; `save_frames` warns,
  naming the site.
- `window.cavitas.atomText("painted")` returns the texts the last saved picture
  inked (site, text, centre, size, colour, beside), in the page's CSS pixels;
  `window.cavitas.atomText()` is the plan for the canvas as it stands.

## Never

- Ink chosen black or white by the atom's own colour, over a backing in that
  colour (first build): a covered atom's text stands on another atom, and a
  border white everywhere was the user's answer.
- Text on an atom left out because the atom is covered (first build).
- Text under a dot or cross: the cross was drawn through the digits.

## Status

- Labels keep clear of atoms, and so of their text; arrows may pass under
  text, which is printed over them.

## Where it lives

`cavitas/studio/atom_text.py` (the keyword), `cavitas/studio/document.py`
(`atom_text=`), `cavitas/studio/movie.py` (warnings), `web/src/viewer/atom-text.ts`
(plan and ink), `web/src/viewer/mark-scene.ts`.

## Checks

`web/scripts/atom-text.test.ts`: centred on the atom; one size per spec fitted
to the smallest atom within 7-12 px; a covered atom printed all the same; an
atom not drawn left out with why; near-black ink by default; beside a dot or
cross, outside its ring.
`tests/test_atom_text.py`: every keyword form and refusal, and in Chromium the
texts painted on a CO2 pair stand on their atoms with both near-black ink and
white border under each.

On a CI-NEB band of twelve alternating formates, frame 12 (card camera), with letters on the
twelve formate C, indices on their H, α, β and * on three O, H arrows and two
labels: every text printed, none left out; the H that move end-on carry their
index outside the dot's or cross's ring.
