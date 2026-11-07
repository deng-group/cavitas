# Product

Derived from `docs/reference.md` and `design.md`; no separate
interview. `design.md` is the visual half and is the authority on anything this
file does not cover.

## Register

product

## Users

Materials researchers preparing an initial structure for a calculation someone
else's code will run. They arrive with a metal-organic framework in a CIF, ask
which cavities admit carbon dioxide, place a molecule into a named one, look at
the result, adjust its orientation by hand, and hand the structure to the next
step — a relaxation, an adsorption study, a molecular dynamics run.

They are in a task, not browsing. The session is usually a notebook, often on a
compute server reached over SSH, and the viewer is one cell of it. They already
know what a free radius and a van der Waals contact are; nothing needs
explaining to them, and anything that explains itself twice is in their way.

## Product Purpose

Cavitas finds empty cavities in periodic crystal structures and tests whether a
rigid guest molecule fits inside one without an atom-atom collision. It is a
geometry tool and nothing else: no energies, no force fields, no relaxation, no
conformer generation. Success is a periodic structure with guests in chosen
cavities, handed to Python as an `ase.Atoms` or a pymatgen `Structure`, and
regenerable months later from a small record.

The interface exists because a pose found by a search is not always the pose you
want, and the only way to judge that is to look at it and turn it. Everything on
screen serves either placing a guest well or judging whether a structure is
sound.

## Brand Personality

A laboratory instrument, not a dashboard. Three words: precise, quiet, honest.

Precise because every quantity is a number in the same units and under the same
name Python uses, and can be typed as well as dragged for. Quiet because the
palette is achromatic on purpose — every colour on screen belongs to an atom, a
bond or a cavity, and a coloured control would be read as one of them. Honest
because the tool says what it does not know: it warns that hydrogen positions
look wrong rather than correcting them, and it refuses rather than returning a
structure that quietly omits an edit.

## Anti-references

- **The scientific-software dashboard.** Toolbars of unlabelled glyphs, gauges,
  status lights, and a colour scheme borrowed from an oscilloscope.
- **The GUI-first crystal viewer.** A figure produced by dragging that cannot be
  reproduced at all once the window closes. Cavitas emits the call that rebuilds
  the scene; that is the whole difference.
- **The notebook widget with an installation story.** No extension, no
  JupyterLab version to match, no rebuild when the stack updates.
- **Explanatory chrome.** Subtitles under headings, tooltips restating labels,
  onboarding for people who already know the field.

## Design Principles

**Anything you can drag for, you can type.** A figure is found by dragging and
kept by typing. Every control has a Python argument of the same meaning and the
same name, so what is on screen can always be written down.

**Colour means chemistry.** The panel is achromatic so the scene is not. The one
exception is a number the interface is telling you is wrong, and it always
carries a second, non-colour channel as well.

**The scene is the display type.** Nothing in the panel is set above 13px and no
heading competes with the structure. Sections are one line until they are
opened; a value on a closed line, never a description of it.

**Say it where it is read.** An axis letter goes inside the box, not above it. A
unit goes in the legend or in the field. A note appears only where it is true.

**Refuse rather than guess.** A structure that silently dropped a hand
adjustment, or a recipe replayed against the wrong framework, is worse than an
error naming the problem.

## Accessibility & Inclusion

WCAG 2.1 AA on text contrast. The panel's three inks are semantic rather than
fixed: primary, muted and faint are derived from the canvas and the material
under them, with the faint role still meeting 4.5:1. The material stays neutral
so colour continues to mean chemistry rather than interface state.

Every meaning carried by colour is carried by something else as well: an
unparseable field sets `aria-invalid`, and a negative clearance takes a warning
glyph as well as the danger colour. Every control is reachable and operable from
the keyboard, arrow keys step every numeric field, and the focus ring is a solid
2px ink outline rather than a tint.

`prefers-reduced-motion: reduce` collapses every transition to 0.01ms. Motion in
this interface only ever conveys state — a section opening, a control answering
— so there is nothing to lose by removing it.
