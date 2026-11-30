# Split: link groups of separate pages

## Demand

- **Separate viewer pages move together as a split's panes do.** On a board every structure is its own card, an
  exported page in its own iframe, so it can be moved, resized and commented on alone and many can be spread over a
  page; a `Split` locks its panes into one page. `View(..., link_group="name", link=(...))` puts a page in a group,
  and every open page of the group on the same origin (iframes of one page, or separate tabs) shares what a split's
  panes share: rotation, pan, zoom and the playhead (frame, play or pause, rate). `link` takes the names
  `Split(link=...)` takes and means the same. A page opened later takes the group's camera and frame.
  *(user, 2026-11-23)*
- **A control page with no structure drives the group:** `cavitas.Controls(link_group="name").export(path)`, with
  play and pause, a frame slider with the frame count, the rate, reset view, look down a, b or c, and a switch per
  channel to bond or free it. It drives every page of the group and shows their state. *(user, 2026-11-23)*
- **It works in a static export with no Python server**: the transport is in the browser, and it reuses the split's
  pane link rather than a second protocol. *(user, 2026-11-23)*
- Pages with different cells or frame counts behave as a split's panes do; a page applying a camera it was told does
  not send it on; dragging one page keeps the others at a split's frame rate; two boards open at once do not drive each
  other (the group is scoped by origin and an optional scope key); a view with no `link_group` behaves as before.
  *(user, 2026-11-23)*

## Behaviour

- **A page of a group is a split pane whose shell is the group.** The pane half is a split pane's own
  (`shell/pane.ts`): it reports each view a hand makes, as it travels (`viewer/gl/camera-math.ts`), takes the link's
  view on the channels it carries, each page keeping its own framing, and draws where the playhead's motion
  (`shell/clock.ts`) stands on its own frames, holding its last past its end. In place of the shell, every page holds
  the group's motion and last view (`link/group.ts`) and says each change on the group's line with the `motion`
  and `view` messages a split page says to its synchronized window (`link/protocol.ts`). A page keeps its own
  list, panel and controls: its play button, rail, keys, rate and mode move the group's playhead.
- **The line** is named by the group's scope and name (`link/group-channel.ts`) and has two routes. The same-origin
  frames of one page (a board's cards) are called directly, in the task the hand's input ran in, so every card draws a
  view the hand made in the same painted frame, as a split's panes do; a `BroadcastChannel` reaches the rest of the
  origin (separate tabs). Each message carries its sender and a number, and a page that took it directly drops the
  broadcast copy. A page never hears itself; no server or relaying parent stands between pages.
  *(user, 2026-11-23: "the link should be smooth and real time")* The scope is the page address's `link_scope` query parameter, else the `link_scope=` the view was built
  with, else none: a host shows one board's cards in one scope by adding `?link_scope=` to their addresses, with
  no new export.
- **Joining.** A page whose camera has framed its scene says `join` with its frame count; every page already in the
  group answers with a `reading` addressed to it: the motion, the rate, the last view a hand made, the channels and
  each page's frame count. The page takes the first answer's motion and channels, and the first view any answer
  carries, on its bonded camera channels. A page that hears no answer in 250 ms starts the group from where it stands;
  its own opening view is never said, so opening a page never moves the others.
- **The playhead** is as long as the longest page's frames (each page's count, said at `join` and in every
  `reading`, and forgotten when the page closes). Play starts a clock (`startPlayback`, as a lone viewer's play
  does), pause stands it on the frame it reached, a slider or a step stands it on a frame. A page shorter than the
  playhead holds its last frame, and holding it is not a step of its own.
- **No echo.** A told view is set down as the pane's applied view and reported back unchanged, which the pane drops;
  a told motion writes the page's playback store to what the motion says, which matches the motion and is not taken as
  a hand. After a look the control page asked for, a page does not say the camera it settles on for 600 ms: every page
  turns itself, down its own cell's vector.
- **A drag** sends the pane's view on every frame the hand moves it, as a split pane tells its shell; the other pages
  set it down for their next frame.
- **Channels.** The group shares the channels the view was built with (all four by default). The control page's
  switches bond or free one for every page (`channels`); a page that joins takes the group's. A freed camera channel is
  neither applied nor said; a freed playhead leaves each page's motion its own.
- **The control page** (`static/controls.tsx`) is a page of the group with no frames of its own. It shows the
  group's name, how many pages with a structure are open, the frame and the frame count, the rate, the four looks
  (reset view, down a, down b, down c: each page turns down that lattice vector of its own cell), and one switch a
  channel. Exported, its manifest's kind is `controls` and its document is `{"controls": linkGroup}`.
- A view's document carries `linkGroup: {name, scope?, channels}`. A view without one, and a split's pane, never
  joins a group.

## Never

- A second link protocol or a server in the path: a group says the split's messages over a browser line.
- A page that opens moving the pages already open.
- A group heard across scopes or origins.

## References

- `BroadcastChannel`, HTML Living Standard, §9.5 "Broadcasting to other browsing contexts":
  https://html.spec.whatwg.org/multipage/web-messaging.html#broadcasting-to-other-browsing-contexts
