# Panel: no native tooltips

## Demand

- Of the browser's hover box over a tab: "I do not want the extra text (the grag box here, like an alt) to display.
  add this to global notes, I dont like it" *(user, 2026-11-04)*.

## Behaviour

- **No native tooltips.** Nothing in the interface carries a DOM `title`, so the browser's own grey box never
  appears over a control, a row, a caption or a tab. A control's name is its `aria-label`; a longer word on what it
  does, where one is worth keeping, is its `aria-description`, read to a screen reader and never drawn.
- A text cut short by its column stays cut short: no tooltip spells it out.
- The app's own drawn tooltips (`IconButton`'s `tooltip` side, the `Tooltip` component) are not the browser's box
  and are untouched by this rule *(from code)*.
- The Workspace's tab strip follows the same rule (`../desktop/workspace.md`).
