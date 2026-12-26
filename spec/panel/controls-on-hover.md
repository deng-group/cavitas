# Panel: controls on hover

## Demand

- **An option hides the viewer's buttons unless the pointer is over the scene, and they fade in and out.** On a board
  of many cards a row of buttons on every card hides the structures. *(user, 2026-11-23: "add a option to hide buttons
  unless hovering, with buttoning having fade animation")*
- **It is off by default: the buttons stay shown until asked otherwise.** *(user, 2026-12-21: "make sure its buttons do not fade when not hover as default"; from 2026-11-23 to 2026-12-21 it was on by default, user, 2026-11-23: "make it default show no button unless hovered")*
- **The fade is smooth, and a panel fades through matte glass.** *(user, 2026-11-26: "the fade in and out is shit. not
  smooth. for the panels, add a strong matt glass that fade in during the overall increase of transparency to make the
  panel fade looks more natural")*

## Behaviour

- `chromeOnHover` (`chrome_on_hover=` from Python, "Controls on hover" in Scene), off by default; `chrome_on_hover=True`
  fades the controls. On, the
  buttons and the surfaces that are controls (the panel button, the corner buttons, the strip's controls, the frame
  rail, the widgets, an open list or panel) fade out when the pointer leaves the scene and fade back in when it returns,
  or when one of them takes the keyboard's focus. The caption and the axis key stay: they are about the picture, not
  controls.
- The fade is one number, `--chrome-shown` (a registered custom property, 1 shown to 0 gone), run on the controls'
  containers over `--chrome-fade-in` (360 ms) and `--chrome-fade-out` (560 ms) with an even ease, and shared with the
  full-screen mode. Opacity is never put on a container: an element below full opacity is a backdrop root, so the
  glass inside it would blur nothing and the frost would drop out for the whole fade, then snap back. Each frosted
  surface fades itself instead, in two halves: what it holds sinks under its frost while the blur deepens by
  `--chrome-matte-blur` (36 px) and the fill thickens toward the surface colour (`--fade-matte`); then the matte
  clears, blur and fill thinning to nothing together (`--fade-clear`), so the scene comes back through a softening
  frost rather than as a sharp image under a pale card; the card's edge and shadow go in the last tenth. Coming back
  runs the same way in reverse.
- A faded control is transparent until the fade is done and then not rendered at all (`display: none`, flipped at the
  end of the fade out with `transition-behavior: allow-discrete`, and back at once on waking, the fade in running from
  `@starting-style`). A faded glass button is still a composited layer, and a still viewer's readouts (a playing run's
  frame label) laid out the whole row on every change, in every card of a board: sixty cards carried a thousand layers
  and a burst of forced layouts that cost the host page's pan half its frame time *(user, 2026-11-27: "optimize it so
  that at full warm up it can be smooth")*. The same holds for the pill a plain scroll shows (`.scroll-hint`, hidden
  after its fade) and the frost's blur under the axes key (`.scene-gizmo`), which a viewer the pointer is not over
  draws as its tint alone. A
  pointer can reach a control only by crossing the scene, which has already woken it, and the scene's own focusable box
  (`Viewport`, tab index 0) takes the keyboard's focus and wakes the controls too, so the next Tab reaches them;
  a control that takes the keyboard's focus wakes the controls too, as does the full-screen mode's reveal (a pointer at the screen's edge brings every
  pane's controls back). Leaving waits 300 ms before the fade starts, so a pointer crossing from one card to the
  next does not flicker the controls of the card it passed.
- It applies to a viewer on its own (a page, a card, a cell), not to a split's panes: their page fades and wakes them
  all together. It applies only while `showChrome` is on; `showChrome` off still takes the controls away outright. It stays with
  its window (`STAYS_WITH_ITS_WINDOW`), as `showChrome` does, and cannot be a widget, since it hides them.

## Never

- Opacity on a container of frosted glass during a fade.

- A control that can be reached without first being shown: a faded control wakes before the pointer or the focus reaches it.

## References

- Backdrop root, Filter Effects Module Level 2 (W3C): https://drafts.fxtf.org/filter-effects-2/#BackdropRoot
- `@property`, MDN: https://developer.mozilla.org/en-US/docs/Web/CSS/@property
