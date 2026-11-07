# Conservative coverage for buried bricks

## Demand

Resolve the burial-culling correctness risk before optimizing dense close-up and channel drawing.
A visible atom must not disappear because a cell-centre sample claimed that its brick was hidden.
*(user, 2026-10-25: "do 6 then 5")*

## Behaviour

- A brick is buried only when every screen cell touched by its projected rectangle has four opaque atoms
  wholly in front of it, each covering that entire cell. A covered centre alone proves no coverage at its edges.
- Include partial cells at the rectangle and viewport edges. A rectangle outside the viewport proves nothing.
- Coverage and depth tests remain conservative at cell boundaries and depth ties; storing a depth must not
  round it towards the camera and turn an insufficient occluder into a sufficient one.
- An occluder intersecting the near clipping plane cannot certify its full projected disc. Keep the brick
  drawn when a coverage proof is unavailable. Transparency, size rules and exact exports remain unchanged.
- Preserve actual burial where the complete coverage proof holds, including a slab with an open channel.
  General dense triclinic and disordered structures must retain every visible atom.
- **Density never certifies burial** and never enters atom coverage: the volume layer is drawn after the atoms are planned (`rendering/volume-transparency.md`). *(2026-10-29)*

## Checks

Reproduce the old false positives using tiny discs around cell centres and a rectangle that touches an
uncovered neighbouring cell. Test clipped viewport cells, depth ties, resetting, and a seeded independent
pointwise coverage oracle. Exercise the production detail planner and compare budgeted and exact browser
pictures through camera changes, with dense and disordered geometry. New browser checks run five launches
of five rounds. Both frontend builds and the full serial regression matrix must pass.

## Where it lives

`web/src/viewer/gl/buried.ts`, `detail-plan.ts` and their unit/browser checks.
