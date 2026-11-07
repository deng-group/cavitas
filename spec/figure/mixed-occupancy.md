# Figure: mixed occupancy

## Demand

- "check if cavitas can plot the mix cases, if it cannot, [...] add now" *(user, 2026-10-17)*
- "[...] learn how vesta does it" *(user, 2026-10-17)*
- A site shared by elements is visible as one split sphere in the interactive viewer and in `stills` / `page.still`. *(user, 2026-10-17)*

## Behaviour

- One crystallographic site draws one sphere. Its colored circular sectors have angles proportional to the species occupancies. The unoccupied fraction, when the sum is below one, is a white sector. VESTA calls these "circle graphs" for occupancies; its users describe placing several atoms at exactly the same position with separate occupancies and the white remainder. Sources: [VESTA 3 manual, §6.3.4](https://jp-minerals.org/vesta/en/doc/VESTAch6.html), [VESTA users' list, Statistic treatment](https://groups.google.com/g/vesta-discuss/c/6U6d896vrns).
- The sectors are fixed in the view plane, so their angular shares remain readable as the structure turns. The site keeps one position, one pick target, and one depth surface.
- A shared sphere uses the dominant species' drawn radius, including the selected radii table, scale, and stick floor. VESTA documents radii per element and editable per site, but its manual does not state a unique radius rule for coincident mixed species; this is cavitas's explicit choice. Source: [VESTA 3 manual, §12.1.2 and §12.2.2](https://jp-minerals.org/vesta/en/doc/VESTAch12.html).
- Bond search and coloring continue to use cavitas's existing dominant species rule. VESTA searches bonds by user-specified element or site-label pairs and length limits; bicolor bonds take the colors of their endpoint atoms. The manual does not specify which sector of a shared endpoint determines its bond color. Keeping the current rule avoids changing chemistry through a drawing feature. Sources: [VESTA 3 manual, §8.1](https://jp-minerals.org/vesta/en/doc/VESTAch8.html), [§12.1.3](https://jp-minerals.org/vesta/en/doc/VESTAch12.html).
- `legend={"atoms": {...}}` continues to show one labeled swatch per requested element, including species present only as a minority occupant. VESTA's manual describes the Objects tab's element list, not an exported atom legend; users reported adding a legend to VESTA figures manually. Sources: [VESTA 3 manual, §12.2.2](https://jp-minerals.org/vesta/en/doc/VESTAch12.html), [VESTA users' list, Atom Legend](https://groups.google.com/g/vesta-discuss/c/xjVzlnFw6Zo).
- An ordered structure follows the existing draw path and produces the same rows and image. Occupancy data and sector shading are present only in a structure with mixed or partially vacant sites; only their fragments enter the sector lookup.

## Never

- Draw two overlapping full spheres for one site: the nearer surface hides the other occupancy.
- Change bonding, topology, cavity search, or atom counts to make a visual mixture.

## Status

- Implemented in the scene document and WebGL viewer shared by interactive views and stills. The browser pixel check remains unverified in a sandbox where Chromium cannot start.

## Where it lives

- `cavitas/studio/document.py` carries occupied species in `mixedSites`, absent from ordered scene documents.
- `web/src/viewer/rows.ts` and `web/src/viewer/gl/` draw mixed spheres through the same viewer and still path.
- `web/src/viewer/legend/legend.ts` includes minority elements in the atom key.

## Checks

- A two-species site produces sectors with the stated occupancy fractions; a vacancy takes the remainder.
- An ordered structure's drawing rows and pixels are unchanged.
- A still of `CoNi-mixed-occupancy.cif` shows Ni-colored pixels on mixed metal sites.
