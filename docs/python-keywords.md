# Python keywords for every panel control

Every control of the viewer's panel is reached by a keyword of `cavitas.View`, listed here by the panel app it sits in.
A keyword given in the call outranks what the browser remembers, and a keyword left out opens at what the browser
remembers, or at the default. This page is written by the `web/` build; the list it is written from is
`web/src/settings/registry.ts` with `web/src/state/python-parameters.ts`.

```python
cavitas.View(
    structure,
    cavity_overrides={"A": {"color": "#ff3b30"}, "B2": {"hidden": True}},
    camera_view="iso",
    fog=0.5,
)
```

## Structure

| Keyword | Type | Default | Panel control | What it sets |
|---|---|---|---|---|
| `window` | `Any` | `{"origin": (0, 0, 0), "offset": (0, 0, 0), "tolerance": 1, "guests": ()}` | Window | Where the lattice box is placed. |
| `cut` | `Any` | `None` | Cut | The plane clipping the drawn structure. |
| `periodic_opacity` | `float` | `1` | Framework | How solid the framework is drawn in the repeated cells. |
| `periodic_guest_opacity` | `float` | `1` | Guest | How far a repeated guest fades from whatever the guests are set to |
| `show_periodic_context` | `bool` | `True` | Show periodic context | Add atoms beyond the box faces so the framework reads as continuous. |
| `show_guest_periodic_context` | `bool` | `True` | Guests | Draw the guests in the boundary copies as well as the framework |
| `periodic_context_opacity` | `float` | `1` | Opacity | How far boundary copies depart from the framework or guest they complete |
| `show_unit_cell` | `bool` | `True` | Show unit cell | Draw the edges of the lattice box. |
| `cell_color` | `str` | `"#555b66"` | Colour | The colour of the lattice box's edges. |
| `cell_width` | `float` | `0` | Width | Zero draws a one-pixel hairline, which does not scale with the figure |
| `complete_bonds_across_faces` | `bool` | `True` | Complete bonds across faces | Draw the atoms beyond a face that finish bonds leaving the drawn cells |
| `periodic_context` | `Literal["auto", "manual"]` | `"auto"` | Boundary copies | Keep the same periodic copies throughout the frame list |
| `boundary_padding` | `float` | `2` | Padding | How far past the box faces boundary copies are gathered. |
| `stretched_bond_threshold` | `float` | `0.15` | Grey when stretched | Fraction longer than the scene's stated bond reference |
| `show_declined_bonds` | `bool` | `True` | Dash when declined | Draw the pairs that came within the band below of their own cutoff and did not clear it |
| `declined_bond_threshold` | `float` | `0.1` | Declined within | Fraction past its cutoff a contact may be and still be dashed |
| `atom_radii` | `Literal["vdw", "covalent"]` | `"covalent"` | Radius | Choose the radius table used to draw atoms. |
| `atom_scale` | `float` | `0.5` | Scale | Scale each atom relative to its radius in the selected table. |
| `stick_radius` | `float` | `0.12` | Radius | The radius of every bond. |
| `framework_style_override` | `bool` | `False` | Framework style override | Give framework atoms sizes of their own. |
| `framework_atom_radii` | `Literal["vdw", "covalent"]` | `"covalent"` | Framework atom radii | The radius table for the framework. |
| `framework_atom_scale` | `float` | `0.5` | Framework atom scale | The sphere scale for the framework. |
| `framework_stick_radius` | `float` | `0.12` | Framework stick radius | The bond radius for the framework, in ångström. |
| `framework_opacity` | `float` | `1` | Opacity | How solid the cell under study is drawn, so what sits inside it can be seen |
| `guest_style_override` | `bool` | `False` | Guest style override | Give guest atoms sizes of their own. |
| `guest_atom_radii` | `Literal["vdw", "covalent"]` | `"covalent"` | Guest atom radii | The radius table for the guests. |
| `guest_atom_scale` | `float` | `0.5` | Guest atom scale | The sphere scale for the guests. |
| `guest_stick_radius` | `float` | `0.12` | Guest stick radius | The bond radius for the guests, in ångström. |
| `guest_opacity` | `float` | `1` | Opacity | How solid every guest is drawn, in the cell under study and in every repeat of it |
| `show_guest_edge` | `bool` | `False` | Show guest edge | Trace the silhouette of each guest molecule. |
| `guest_edge_through` | `bool` | `True` | Through the structure | Draw the line even where the framework stands in front of the guest |
| `guest_edge_color` | `str` | `"#ffffff"` | Colour | The colour of the line traced around each guest. |
| `guest_edge_width` | `float` | `0.06` | Width | How far the line stands outside the guest |
| `guest_edge_opacity` | `float` | `1` | Opacity | The line's own opacity, which does not follow the guest's |
| `show_polyhedra` | `bool` | `False` | Show polyhedra | Draw a solid around each framework node with enough corners to enclose one. |
| `polyhedra_opacity` | `float` | `0.85` | Fill | How solid a polyhedron in the cell under study is drawn |
| `show_volume` | `bool` | `True` | Show density | Draw the probability density the scene carries |
| `volume_mode` | `Literal["cloud", "surface", "contours"]` | `"surface"` | Mode | A cloud of dots, nested surfaces at fractions of the peak, or contour lines on a lattice plane |
| `volume_opacity` | `float` | `0.35` | Opacity | Each dot's and each surface sheet's alpha |
| `smooth_motion` | `bool` | `True` | Smooth motion | Draw a run whose cell changes in its cell fitted by a damped spline, each atom at its own place in the cell, so the cell's frame-to-frame shake goes; the file is not changed |
| `smooth_motion_damping` | `int` | `10` | Damping | A change of the cell faster than this many frames is smoothed out; a slower one is kept |
| `volume_color` | `str` | `"#c2255c"` | Colour | The density's one colour |
| `polyhedra_color` | `str \| None` | `None` | One colour | Otherwise each node is the colour of the atom at its centre |
| `box` | `Any` |  | Lattice box | Where the lattice box stands, as an origin, a site to centre on, or the box mapping the Lattice box page shows. |

## Scene

| Keyword | Type | Default | Panel control | What it sets |
|---|---|---|---|---|
| `rendering` | `Literal["shaded", "soft", "matte"]` | `"soft"` | Shading | How hard the light falls across the atoms |
| `light` | `tuple[float, float]` | `(24, 30)` | Light direction | Light direction relative to the camera: right and above, in degrees. |
| `saturation` | `float` | `1` | Colour | How much of the element colour is kept; the rest comes off as grey |
| `transition` | `Literal["morph", "cut"]` | `"morph"` | Transition | How a discrete step between structures is drawn. |
| `transition_duration` | `float` | `600` | Transition duration | The duration of a step taken by hand, in milliseconds. |
| `playback_path` | `Literal["curve", "straight"]` | `"curve"` | Playback path | The path drawn between the samples of a sequence. |
| `background_color` | `str` | `"#ffffff"` | Background | The colour the scene is drawn on. |
| `show_background` | `bool` | `True` | Show background | Paint the background; off, the scene stands on the page that hosts it. |
| `camera_projection` | `Literal["perspective", "orthographic"]` | `"orthographic"` | Projection | Perspective shrinks what is far away; orthographic draws it head-on at one scale. |
| `axes` | `bool \| str \| Mapping[str, Any]` | `{"show": True, "labels": "abc", "anchor": "picture", "corner": "bottom-left", "point": (0, 0, 0), "size": 0.12, "unit": "view", "margin": 12, "ink": "none"}` | Axes | Choose the directions, position and size of the axis display. |
| `show_outline` | `bool` | `False` | Outline | Draw a contour around each atom, so overlapping spheres stay apart |
| `adaptive_resolution` | `bool` | `False` | Lower resolution while moving | Draw a turning or playing scene at a lower resolution when the card cannot keep up; off keeps every frame sharp. |
| `ambient_occlusion` | `bool` | `False` | Ambient occlusion | Darken the creases and contacts where surfaces hide light from one another |
| `fog` | `float` | `1` | Depth fog | How much of itself the back of the structure keeps; the haze thickens with depth rather than cutting off |
| `auto_spin` | `bool` | `False` | Spin | Turn the scene slowly about the vertical axis. |
| `panel_open` | `bool` | `True` | Panel open | Open or close the settings panel. |
| `panel_width` | `float` | `400` | Panel width | The width of the floating settings panel, in pixels. |
| `show_panel_toggle` | `bool` | `True` | Panel button | Show the button that reopens this panel |
| `show_title` | `bool` | `True` | Show title | Draw the scene title on the picture. |
| `show_chrome` | `bool` | `True` | Show chrome | Show the viewer controls over the picture. |
| `chrome_on_hover` | `bool` | `False` | Controls on hover | Fade the viewer's buttons out until the pointer is over the picture. |
| `frame_beside_panel` | `bool` | `True` | Frame beside panel | Move the picture into the free space beside the open panel. |
| `theme` | `Literal["light", "dark", "print"]` |  | Theme | Sets the background, cell edges and guest edges at once. |
| `camera_angles` | `tuple[float, float, float]` |  | Camera | The view the scene opens at, measured from the framing it would otherwise open at. |
| `camera_offset` | `tuple[float, float, float]` |  | Camera | The view the scene opens at, measured from the framing it would otherwise open at. |
| `camera_zoom` | `float` |  | Camera | The view the scene opens at, measured from the framing it would otherwise open at. |
| `camera_view` | `Literal["x", "y", "z", "iso"]` |  | Look along | Open looking down x, y or z, or at the isometric view; camera_angles, when given, are used instead. |
| `camera_fit` | `Literal["all", "central"]` |  | Fit | Open framing everything drawn, or only the central cell. |

## Properties

| Keyword | Type | Default | Panel control | What it sets |
|---|---|---|---|---|
| `property_series` | `Literal["energy", "fmax", "frms", "pressure"]` | `"energy"` | Property series | Choose which quantity is plotted over the frames. |
| `property_relative` | `bool` | `True` | From the first frame | Energy measured from the first frame's, as a band's barrier is read |

## Cavities

| Keyword | Type | Default | Panel control | What it sets |
|---|---|---|---|---|
| `show_cavities` | `bool` | `False` | Show cavities | Draw the cavity markers reported by the search. |
| `cavity_mode` | `Literal["spheres", "regions", "channels"]` | `"spheres"` | Cavity mode | Draw each cavity as its largest sphere, as the region of space it owns, or as the empty channel left in a solid filling the rest. |
| `cavity_accuracy` | `Literal["low", "medium", "exact"]` | `"low"` | Accuracy | How closely the session searches: low and medium read spheres and regions off one 0.6 or 0.35 Å grid; exact is the full search. Changing it searches again. |
| `channel_wall_color` | `str` | `"#9aa4ae"` | Channel wall colour | The colour of the solid the channels are cut through. |
| `cavity_style` | `Literal["blur", "acrylic", "solid"]` | `"blur"` | Cavity style | Choose how the volume of a cavity is painted. |
| `cavity_hides_behind` | `bool \| None` | `None` | Hide what is behind | Let a marker occlude the markers behind it; null follows its style. |
| `cavity_opacity` | `float` | `0.25` | Fill | The fill of every marker; a group or cavity fill set below replaces it. |
| `cavity_color_by` | `Literal["group", "size"]` | `"group"` | Colour by | One colour per symmetry family, or a colour read off each cavity's free radius |
| `cavity_color_scale` | `Literal["viridis", "plasma", "turbo"]` | `"viridis"` | Scale | The colours the values are read off, smallest on the left |
| `cavity_color_range` | `tuple[float, float] \| None` | `None` | Cavity color range | The part of the colour scale in use, from its first end to its last. |
| `cavity_size_spacing` | `Literal["linear", "log", "rank"]` | `"linear"` | Spacing | How the radii are spread along the scale; Rank separates close sizes best |
| `cavity_size_range` | `tuple[float, float] \| None` | `None` | Cavity size range | The free radii at the two ends of the size scale. |
| `cavity_border_mode` | `Literal["rim", "none"]` | `"rim"` | Border | Trace the marker's edge with an outline, or leave it plain |
| `cavity_border_width` | `float` | `0.08` | Width | Width of the outline outside the marker |
| `cavity_border_opacity` | `float` | `0.65` | Opacity | Outline opacity, independent of the marker fill |
| `region_outline` | `Literal["edges", "silhouette", "none"]` | `"edges"` | Outline | Line each region's edges as a drawing would: Edges adds folds and cut faces to the silhouette |
| `region_outline_width` | `float` | `2` | Outline width | Width of the outline on screen |
| `region_outline_color` | `str \| None` | `None` | Outline colour | One colour for every outline, instead of each region's own darkened |
| `region_outline_opacity` | `float` | `1` | Outline opacity | Opacity of the outline, independent of the fill |
| `region_crease` | `bool` | `True` | Crease lines | Also line a wall where it turns sharply, as at the rim of an opening |
| `cavity_blend` | `bool` | `False` | Blend overlaps | Let markers show through one another instead of hiding what is behind |
| `cavity_probe_radius` | `float` | `0` | Cavity probe radius | The radius of the smallest sphere a cavity has to admit. |
| `cavity_top_k` | `float` | `0` | Top k | Keep only this many of the cavities that clear the floor, ranked by free radius; 0 keeps every one of them, and nothing is searched again either way |
| `find_cavities_on_open` | `bool` | `False` | Find cavities on open | Search each scene that arrives without cavities once, using the kernel. |
| `label_cavities` | `bool` | `True` | Label cavities | Name each cavity marker with its label. |
| `cavity_label_opacity` | `float` | `1` | Tag opacity | How solid the badge behind a name is; turned down, the structure shows through it |
| `labels_in_front` | `bool` | `True` | Always in front | Draw labels over the scene instead of on the marker |
| `label_periodic_cavities` | `bool` | `False` | Name neighbour copies | Also name the markers repeated into the neighbouring cells |
| `show_periodic_cavities` | `bool` | `True` | Into neighbouring cells | One copy of every cavity in each cell the lattice repeat draws |
| `show_boundary_cavity_images` | `bool` | `True` | Across cell faces | A marker reaching past a face is drawn on both sides of it, as a molecule is |
| `periodic_cavity_opacity` | `float \| None` | `None` | Pin fill | Otherwise a copy fades with the cell it sits in |
| `periodic_cavity_border_width` | `float \| None` | `None` | Copy width | The outline width of a repeated marker; off keeps the original's. |
| `periodic_cavity_border_opacity` | `float \| None` | `None` | Copy outline opacity | The outline opacity of a repeated marker; off fades it with its own fill. |
| `cavity_overrides` | `Mapping[str, CavityOverride]` |  | Group and cavity style | Colour, fill opacity and visibility per family ("A") or per cavity ("A1"); a cavity's entry wins over its family's. |
| `cavity_tolerance` | `float` |  | Tolerance | The symmetry tolerance in ångström the cavities are grouped into families at; one of the values the search measured. |
| `poses` | `Mapping[str, Pose]` |  | Guest pose | Each guest's rotation in degrees and shift in ångström, keyed by the cavity label it sits in. |

## Settings › Interaction

| Keyword | Type | Default | Panel control | What it sets |
|---|---|---|---|---|
| `scroll` | `Literal["auto", "zoom", "pan"]` | `"auto"` | Two fingers | How the scene reads a scroll it takes, from a wheel or two fingers on a trackpad |
| `plain_scroll` | `Literal["auto", "page", "scene"]` | `"auto"` | Scroll | Whose a plain scroll over the scene is |
| `ctrl_scroll` | `Literal["zoom", "pan"]` | `"zoom"` | Ctrl scroll | What a scroll with Ctrl held does; a trackpad pinch does the same. |
| `alt_scroll` | `Literal["fog", "off"]` | `"fog"` | Alt scroll | What a scroll with Alt held does; off passes it on as a plain scroll. |
| `rotate_about` | `Literal["center", "pointer"]` | `"center"` | Rotate about | What a drag turns the scene around |
| `drag_cell_edges` | `bool` | `True` | Drag cell edges | Pull an outer edge of the cell box out to repeat the cell that way; push it in to take one back |
| `twist` | `bool` | `True` | Twist to roll | Turning two fingers spins the scene in the plane of the screen |

## Settings › Preferences

| Keyword | Type | Default | Panel control | What it sets |
|---|---|---|---|---|
| `remember_settings` | `bool` | `True` | Auto-save settings | Save every setting as it is changed (fog, outlines, colours, the camera), so this structure reopens as you left it and new ones start that way |
| `sync_settings` | `Literal["off", "style", "all"]` | `"style"` | Share across viewers | Send a setting changed here to every other viewer that is open, and take theirs |

## Export

| Keyword | Type | Default | Panel control | What it sets |
|---|---|---|---|---|
| `image_scale` | `float` | `2` | Image scale | How far the canvas is enlarged for a capture, and for that capture alone. |
| `image_transparent` | `bool` | `True` | Image transparent | Leave the background out of the saved picture. |
| `image_crop` | `bool` | `False` | Image crop | Trim the saved picture to what the scene drew. |
| `margin` | `float` | `8` | Image margin | The space a cropped picture keeps around what it drew. |
| `center_box` | `bool` | `False` | Center box | Widen a cropped picture so the lattice box stands in its middle. |

## Settings › Widgets

| Keyword | Type | Default | Panel control | What it sets |
|---|---|---|---|---|
| `widgets` | `Mapping[str, Any]` | `{"active": "widgets", "sets": ({"id": "widgets", "name": "Widgets", "widgets": ()})}` | Widgets | The settings that stand on the scene as controls of their own, in order. |
