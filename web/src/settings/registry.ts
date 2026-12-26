import type { Settings } from "./schema";

export interface SettingDefinition {
  label: string; help: string; app: string; keywords: string[];
  kind: "toggle" | "choice" | "slider" | "colour" | "text";
  members?: Record<string, { label: string; help: string; ariaLabel?: string }>;
  ariaLabel: string; group?: string; min?: number; max?: number; step?: number; decimals?: number;
  /** The Python keyword, when it is not the key in snake case. */
  python?: string;
}

/** Presentation is declared here; Zod alone supplies types, choices and defaults. */
export const SETTINGS_REGISTRY = {
  repeat: {"label":"Repeat","help":"Cells drawn along each lattice direction.","ariaLabel":"Repeat","group":"structure.repeat","kind":"text","app":"Structure","keywords":["repeat"],"members":{"a.count":{"label":"a cells","help":"Cells drawn along the a axis.","ariaLabel":"Cells along a"},"a.mode":{"label":"a direction","help":"Which side of the original cell is repeated.","ariaLabel":"Repeat direction along a"},"b.count":{"label":"b cells","help":"Cells drawn along the b axis.","ariaLabel":"Cells along b"},"b.mode":{"label":"b direction","help":"Which side of the original cell is repeated.","ariaLabel":"Repeat direction along b"},"c.count":{"label":"c cells","help":"Cells drawn along the c axis.","ariaLabel":"Cells along c"},"c.mode":{"label":"c direction","help":"Which side of the original cell is repeated.","ariaLabel":"Repeat direction along c"}}},
  window: {"label":"Window","help":"Where the lattice box is placed.","app":"Structure","keywords":["window"],"kind":"text","ariaLabel":"Window"},
  cut: {"label":"Cut","help":"The plane clipping the drawn structure.","app":"Structure","keywords":["cut"],"kind":"text","ariaLabel":"Cut"},
  rendering: {"label":"Shading","help":"How hard the light falls across the atoms","ariaLabel":"How hard the light falls across the atoms","group":"scene.canvas","kind":"choice","app":"Scene","keywords":["rendering"]},
  light: {"label":"Light direction","help":"Light direction relative to the camera: right and above, in degrees.","ariaLabel":"Light direction","group":"scene.canvas","kind":"slider","min":-90,"max":90,"step":1,"decimals":0,"app":"Scene","keywords":["light"],"members":{"0":{"label":"Light from right · °","help":"Degrees to the right of the camera; negative is from the left"},"1":{"label":"Light from above · °","help":"Degrees above the camera; negative is from below"},"right":{"label":"Light from right · °","help":"Degrees to the right of the camera; negative is from the left"},"above":{"label":"Light from above · °","help":"Degrees above the camera; negative is from below"}}},
  saturation: {"label":"Colour","help":"How much of the element colour is kept; the rest comes off as grey","ariaLabel":"Colour","group":"scene.canvas","kind":"slider","step":0.05,"app":"Scene","keywords":["saturation"]},
  periodicOpacity: {"label":"Framework","help":"How solid the framework is drawn in the repeated cells.","ariaLabel":"Framework","group":"structure.neighbours","kind":"slider","app":"Structure","keywords":["periodic opacity"]},
  periodicGuestOpacity: {"label":"Guest","help":"How far a repeated guest fades from whatever the guests are set to","ariaLabel":"Guest","group":"structure.neighbours","kind":"slider","app":"Structure","keywords":["periodic guest opacity"]},
  showPeriodicContext: {"label":"Show periodic context","help":"Add atoms beyond the box faces so the framework reads as continuous.","app":"Structure","keywords":["show periodic context"],"kind":"toggle","ariaLabel":"Draw periodic context","group":"structure.periodic-context"},
  showGuestPeriodicContext: {"label":"Guests","help":"Draw the guests in the boundary copies as well as the framework","ariaLabel":"Draw guests in periodic context","group":"structure.periodic-context","kind":"toggle","app":"Structure","keywords":["show guest periodic context"]},
  periodicContextOpacity: {"label":"Opacity","help":"How far boundary copies depart from the framework or guest they complete","ariaLabel":"Opacity","group":"structure.periodic-context","kind":"slider","app":"Structure","keywords":["periodic context opacity"]},
  showUnitCell: {"label":"Show unit cell","help":"Draw the edges of the lattice box.","app":"Structure","keywords":["show unit cell"],"kind":"toggle","ariaLabel":"Draw unit cell edges","group":"structure.cell"},
  cellColor: {"label":"Colour","help":"The colour of the lattice box's edges.","ariaLabel":"The colour the unit cell edges are drawn in","group":"structure.cell","kind":"colour","app":"Structure","keywords":["cell color"]},
  cellWidth: {"label":"Width · Å","help":"Zero draws a one-pixel hairline, which does not scale with the figure","ariaLabel":"Width · Å","group":"structure.cell","kind":"slider","min":0,"max":0.3,"step":0.01,"app":"Structure","keywords":["cell width"]},
  completeBondsAcrossFaces: {"label":"Complete bonds across faces","help":"Draw the atoms beyond a face that finish bonds leaving the drawn cells","ariaLabel":"Complete bonds across cell faces","group":"structure.neighbours","kind":"toggle","app":"Structure","keywords":["complete bonds across faces"]},
  periodicContext: {"label":"Boundary copies","help":"Keep the same periodic copies throughout the frame list","ariaLabel":"Periodic context coverage","group":"structure.periodic-context","kind":"choice","app":"Structure","keywords":["periodic context"]},
  boundaryPadding: {"label":"Padding · Å","help":"How far past the box faces boundary copies are gathered.","ariaLabel":"Padding · Å","group":"structure.periodic-context","kind":"slider","min":0,"max":10,"step":0.1,"app":"Structure","keywords":["boundary padding"]},
  stretchedBondThreshold: {"label":"Grey when stretched","help":"Fraction longer than the scene's stated bond reference","ariaLabel":"Grey when stretched","group":"structure.bonding","kind":"slider","min":0.02,"max":0.5,"step":0.01,"app":"Structure","keywords":["stretched bond threshold"]},
  showDeclinedBonds: {"label":"Dash when declined","help":"Draw the pairs that came within the band below of their own cutoff and did not clear it","ariaLabel":"Dash the contacts the bonding rule declined","group":"structure.bonding","kind":"toggle","app":"Structure","keywords":["show declined bonds"]},
  declinedBondThreshold: {"label":"Declined within","help":"Fraction past its cutoff a contact may be and still be dashed","ariaLabel":"Declined within","group":"structure.bonding","kind":"slider","min":0.01,"step":0.01,"app":"Structure","keywords":["declined bond threshold"]},
  atomRadii: {"label":"Radius","help":"Choose the radius table used to draw atoms.","ariaLabel":"Radius table","group":"structure.atoms.spheres","kind":"choice","app":"Structure","keywords":["atom radii"]},
  atomScale: {"label":"Scale","help":"Scale each atom relative to its radius in the selected table.","ariaLabel":"Scale","group":"structure.atoms.spheres","kind":"slider","min":0,"max":1,"app":"Structure","keywords":["atom scale"]},
  stickRadius: {"label":"Radius · Å","help":"The radius of every bond.","ariaLabel":"Radius · Å","group":"structure.atoms.sticks","kind":"slider","min":0,"max":0.4,"app":"Structure","keywords":["stick radius"]},
  frameworkStyleOverride: {"label":"Framework style override","help":"Give framework atoms sizes of their own.","app":"Structure","keywords":["framework style override"],"kind":"toggle","ariaLabel":"Framework Style Override"},
  frameworkAtomRadii: {"label":"Framework atom radii","help":"The radius table for the framework.","app":"Structure","keywords":["framework atom radii"],"kind":"choice","ariaLabel":"Framework Atom Radii"},
  frameworkAtomScale: {"label":"Framework atom scale","help":"The sphere scale for the framework.","app":"Structure","keywords":["framework atom scale"],"kind":"slider","ariaLabel":"Framework Atom Scale"},
  frameworkStickRadius: {"label":"Framework stick radius","help":"The bond radius for the framework, in ångström.","app":"Structure","keywords":["framework stick radius"],"kind":"slider","ariaLabel":"Framework Stick Radius"},
  frameworkOpacity: {"label":"Opacity","help":"How solid the cell under study is drawn, so what sits inside it can be seen","ariaLabel":"Opacity","group":"structure.atoms.framework","kind":"slider","app":"Structure","keywords":["framework opacity"]},
  guestStyleOverride: {"label":"Guest style override","help":"Give guest atoms sizes of their own.","app":"Structure","keywords":["guest style override"],"kind":"toggle","ariaLabel":"Guest Style Override"},
  guestAtomRadii: {"label":"Guest atom radii","help":"The radius table for the guests.","app":"Structure","keywords":["guest atom radii"],"kind":"choice","ariaLabel":"Guest Atom Radii"},
  guestAtomScale: {"label":"Guest atom scale","help":"The sphere scale for the guests.","app":"Structure","keywords":["guest atom scale"],"kind":"slider","ariaLabel":"Guest Atom Scale"},
  guestStickRadius: {"label":"Guest stick radius","help":"The bond radius for the guests, in ångström.","app":"Structure","keywords":["guest stick radius"],"kind":"slider","ariaLabel":"Guest Stick Radius"},
  guestOpacity: {"label":"Opacity","help":"How solid every guest is drawn, in the cell under study and in every repeat of it","ariaLabel":"Opacity","group":"structure.atoms.guests","kind":"slider","app":"Structure","keywords":["guest opacity"]},
  showGuestEdge: {"label":"Show guest edge","help":"Trace the silhouette of each guest molecule.","app":"Structure","keywords":["show guest edge"],"kind":"toggle","ariaLabel":"Trace every guest with a line of its own","group":"structure.atoms.guests.edge"},
  guestEdgeThrough: {"label":"Through the structure","help":"Draw the line even where the framework stands in front of the guest","ariaLabel":"Draw the edge through what is in front of it","group":"structure.atoms.guests.edge","kind":"toggle","app":"Structure","keywords":["guest edge through"]},
  guestEdgeColor: {"label":"Colour","help":"The colour of the line traced around each guest.","ariaLabel":"The colour the guest edge is drawn in","group":"structure.atoms.guests.edge","kind":"colour","app":"Structure","keywords":["guest edge color"]},
  guestEdgeWidth: {"label":"Width · Å","help":"How far the line stands outside the guest","ariaLabel":"Width · Å","group":"structure.atoms.guests.edge","kind":"slider","min":0.01,"max":0.3,"step":0.01,"app":"Structure","keywords":["guest edge width"]},
  guestEdgeOpacity: {"label":"Opacity","help":"The line's own opacity, which does not follow the guest's","ariaLabel":"Opacity","group":"structure.atoms.guests.edge","kind":"slider","app":"Structure","keywords":["guest edge opacity"]},
  transition: {"label":"Transition","help":"How a discrete step between structures is drawn.","app":"Scene","keywords":["transition"],"kind":"choice","ariaLabel":"Transition"},
  transitionDuration: {"label":"Transition duration","help":"The duration of a step taken by hand, in milliseconds.","app":"Scene","keywords":["transition duration"],"kind":"slider","ariaLabel":"Transition Duration"},
  playbackPath: {"label":"Playback path","help":"The path drawn between the samples of a sequence.","app":"Scene","keywords":["playback path"],"kind":"choice","ariaLabel":"Playback Path"},
  propertySeries: {"label":"Property series","help":"Choose which quantity is plotted over the frames.","app":"Properties","keywords":["property series"],"kind":"choice","ariaLabel":"Property Series"},
  propertyRelative: {"label":"From the first frame","help":"Energy measured from the first frame's, as a band's barrier is read","ariaLabel":"Plot energy from the first frame","kind":"toggle","app":"Properties","keywords":["property relative"]},
  showCavities: {"label":"Show cavities","help":"Draw the cavity markers reported by the search.","app":"Cavities","keywords":["show cavities"],"kind":"toggle","ariaLabel":"Draw cavity markers","group":"cavities.markers"},
  cavityMode: {"label":"Cavity mode","help":"Draw each cavity as its largest sphere, as the region of space it owns, or as the empty channel left in a solid filling the rest.","app":"Cavities","keywords":["cavity mode","regions","spheres","channels","pores"],"kind":"choice","ariaLabel":"Cavity mode","group":"cavities.markers"},
  cavityAccuracy: {"label":"Accuracy","help":"How closely the session searches: low and medium read spheres and regions off one 0.6 or 0.35 Å grid; exact is the full search. Changing it searches again.","app":"Cavities","keywords":["cavity accuracy","grid","exact","fast"],"kind":"choice","ariaLabel":"Cavity search accuracy","group":"cavities.markers"},
  channelWallColor: {"label":"Channel wall colour","help":"The colour of the solid the channels are cut through.","ariaLabel":"The colour of the channel walls","group":"cavities.markers","kind":"colour","app":"Cavities","keywords":["channel wall color","channel color","pore wall"]},
  cavityStyle: {"label":"Cavity style","help":"Choose how the volume of a cavity is painted.","app":"Cavities","keywords":["cavity style"],"kind":"choice","ariaLabel":"Cavity marker style","group":"cavities.markers"},
  cavityHidesBehind: {"label":"Hide what is behind","help":"Let a marker occlude the markers behind it; null follows its style.","ariaLabel":"Hide the marker behind","group":"cavities.markers","kind":"text","app":"Cavities","keywords":["cavity hides behind"]},
  cavityOpacity: {"label":"Fill","help":"The fill of every marker; a group or cavity fill set below replaces it.","ariaLabel":"Fill","group":"cavities.markers","kind":"slider","app":"Cavities","keywords":["cavity opacity"]},
  cavityColorBy: {"label":"Colour by","help":"One colour per symmetry family, or a colour read off each cavity's free radius","ariaLabel":"Colour cavities by","group":"cavities.colors","kind":"choice","app":"Cavities","keywords":["cavity color by"]},
  cavityColorScale: {"label":"Scale","help":"The colours the values are read off, smallest on the left","ariaLabel":"Colour scale","group":"cavities.colors","kind":"choice","app":"Cavities","keywords":["cavity color scale"]},
  cavityColorRange: {"label":"Cavity color range","help":"The part of the colour scale in use, from its first end to its last.","app":"Cavities","keywords":["cavity color range"],"kind":"colour","ariaLabel":"Cavity Color Range"},
  cavitySizeSpacing: {"label":"Spacing","help":"How the radii are spread along the scale; Rank separates close sizes best","ariaLabel":"Size spacing","group":"cavities.colors","kind":"choice","app":"Cavities","keywords":["cavity size spacing"]},
  cavitySizeRange: {"label":"Cavity size range","help":"The free radii at the two ends of the size scale.","app":"Cavities","keywords":["cavity size range"],"kind":"text","ariaLabel":"Cavity Size Range"},
  cavityBorderMode: {"label":"Border","help":"Trace the marker's edge with an outline, or leave it plain","ariaLabel":"Cavity border","group":"cavities.markers","kind":"choice","app":"Cavities","keywords":["cavity border mode"]},
  cavityBorderWidth: {"label":"Width · Å","help":"Width of the outline outside the marker","ariaLabel":"Width · Å","group":"cavities.markers","kind":"slider","min":0,"max":0.4,"app":"Cavities","keywords":["cavity border width"]},
  cavityBorderOpacity: {"label":"Opacity","help":"Outline opacity, independent of the marker fill","ariaLabel":"Opacity","group":"cavities.markers","kind":"slider","app":"Cavities","keywords":["cavity border opacity"]},
  regionOutline: {"label":"Outline","help":"Line each region's edges as a drawing would: Edges adds folds and cut faces to the silhouette","ariaLabel":"Region outline","group":"cavities.markers","kind":"choice","app":"Cavities","keywords":["region outline","channel outline","silhouette","edges","contour"]},
  regionOutlineWidth: {"label":"Outline width","help":"Width of the outline on screen","ariaLabel":"Outline width","group":"cavities.markers","kind":"slider","min":1,"max":8,"app":"Cavities","keywords":["region outline width","line width"]},
  regionOutlineColor: {"label":"Outline colour","help":"One colour for every outline, instead of each region's own darkened","ariaLabel":"Outline colour","group":"cavities.markers","kind":"colour","app":"Cavities","keywords":["region outline color","line colour"]},
  regionOutlineOpacity: {"label":"Outline opacity","help":"Opacity of the outline, independent of the fill","ariaLabel":"Outline opacity","group":"cavities.markers","kind":"slider","app":"Cavities","keywords":["region outline opacity"]},
  regionCrease: {"label":"Crease lines","help":"Also line a wall where it turns sharply, as at the rim of an opening","ariaLabel":"Crease lines","group":"cavities.markers","kind":"toggle","app":"Cavities","keywords":["region crease","crease lines","curvature lines","rim line","ridge"]},
  cavityBlend: {"label":"Blend overlaps","help":"Let markers show through one another instead of hiding what is behind","ariaLabel":"Blend overlapping markers","group":"cavities.markers","kind":"toggle","app":"Cavities","keywords":["cavity blend"]},
  cavityProbeRadius: {"label":"Cavity probe radius","help":"The radius of the smallest sphere a cavity has to admit.","app":"Cavities","keywords":["cavity probe radius"],"kind":"slider","ariaLabel":"Cavity Probe Radius"},
  cavityTopK: {"label":"Top k","help":"Keep only this many of the cavities that clear the floor, ranked by free radius; 0 keeps every one of them, and nothing is searched again either way","ariaLabel":"How many of the largest cavities to keep","group":"cavity.probe","kind":"slider","app":"Cavities","keywords":["cavity top k"]},
  findCavitiesOnOpen: {"label":"Find cavities on open","help":"Search each scene that arrives without cavities once, using the kernel.","app":"Cavities","keywords":["find cavities on open"],"kind":"toggle","ariaLabel":"Search every scene that opens without cavities"},
  labelCavities: {"label":"Label cavities","help":"Name each cavity marker with its label.","app":"Cavities","keywords":["label cavities"],"kind":"toggle","ariaLabel":"Show cavity labels","group":"cavities.labels"},
  cavityLabelOpacity: {"label":"Tag opacity","help":"How solid the badge behind a name is; turned down, the structure shows through it","ariaLabel":"Tag opacity","group":"cavities.labels","kind":"slider","app":"Cavities","keywords":["cavity label opacity"]},
  labelsInFront: {"label":"Always in front","help":"Draw labels over the scene instead of on the marker","ariaLabel":"Draw labels in front of everything","group":"cavities.labels","kind":"toggle","app":"Cavities","keywords":["labels in front"]},
  labelPeriodicCavities: {"label":"Name neighbour copies","help":"Also name the markers repeated into the neighbouring cells","ariaLabel":"Label repeated markers","group":"cavities.labels","kind":"toggle","app":"Cavities","keywords":["label periodic cavities"]},
  showPeriodicCavities: {"label":"Into neighbouring cells","help":"One copy of every cavity in each cell the lattice repeat draws","ariaLabel":"Repeat markers into neighbouring cells","group":"cavities.copies","kind":"toggle","app":"Cavities","keywords":["show periodic cavities"]},
  showBoundaryCavityImages: {"label":"Across cell faces","help":"A marker reaching past a face is drawn on both sides of it, as a molecule is","ariaLabel":"Repeat markers across cell faces","group":"cavities.copies","kind":"toggle","app":"Cavities","keywords":["show boundary cavity images"]},
  periodicCavityOpacity: {"label":"Pin fill","help":"Otherwise a copy fades with the cell it sits in","ariaLabel":"Pin the fill opacity of repeated markers","group":"cavities.copies","kind":"text","app":"Cavities","keywords":["periodic cavity opacity"]},
  periodicCavityBorderWidth: {"label":"Copy width · Å","help":"The outline width of a repeated marker; off keeps the original's.","ariaLabel":"Copy width · Å","group":"cavities.copies","kind":"slider","min":0,"max":0.4,"app":"Cavities","keywords":["periodic cavity border width"]},
  periodicCavityBorderOpacity: {"label":"Copy outline opacity","help":"The outline opacity of a repeated marker; off fades it with its own fill.","ariaLabel":"Copy outline opacity","group":"cavities.copies","kind":"slider","app":"Cavities","keywords":["periodic cavity border opacity"]},
  showPolyhedra: {"label":"Show polyhedra","help":"Draw a solid around each framework node with enough corners to enclose one.","app":"Structure","keywords":["show polyhedra"],"kind":"toggle","ariaLabel":"Draw coordination polyhedra","group":"structure.polyhedra"},
  polyhedraOpacity: {"label":"Fill","help":"How solid a polyhedron in the cell under study is drawn","ariaLabel":"Fill","group":"structure.polyhedra","kind":"slider","app":"Structure","keywords":["polyhedra opacity"]},
  showVolume: {"label":"Show density","help":"Draw the probability density the scene carries","app":"Structure","keywords":["density","volume","show volume"],"kind":"toggle","ariaLabel":"Draw the density","group":"structure.volume"},
  volumeMode: {"label":"Mode","help":"A cloud of dots, nested surfaces at fractions of the peak, or contour lines on a lattice plane","app":"Structure","keywords":["density mode","volume mode","cloud","isosurface","contour"],"kind":"choice","ariaLabel":"How the density is drawn","group":"structure.volume"},
  volumeOpacity: {"label":"Opacity","help":"Each dot's and each surface sheet's alpha","app":"Structure","keywords":["density opacity","volume opacity"],"kind":"slider","ariaLabel":"Density opacity","group":"structure.volume"},
  smoothMotion: {"label":"Smooth motion","help":"Draw a run whose cell changes in its cell fitted by a damped spline, each atom at its own place in the cell, so the cell's frame-to-frame shake goes; the file is not changed","ariaLabel":"Smooth the trajectory's motion","group":"structure.motion","kind":"toggle","app":"Structure","keywords":["smooth motion","cell shake","barostat","shaking","unit cell"]},
  smoothMotionDamping: {"label":"Damping","help":"A change of the cell faster than this many frames is smoothed out; a slower one is kept","ariaLabel":"Cell damping in frames","group":"structure.motion","kind":"slider","min":10,"max":200,"step":10,"decimals":0,"app":"Structure","keywords":["damping","smooth motion damping","cell smoothing"]},
  volumeColor: {"label":"Colour","help":"The density's one colour","app":"Structure","keywords":["density color","volume color"],"kind":"colour","ariaLabel":"The density's colour","group":"structure.volume"},
  polyhedraColor: {"label":"One colour","help":"Otherwise each node is the colour of the atom at its centre","ariaLabel":"The colour every polyhedron is drawn in","group":"structure.polyhedra","kind":"colour","app":"Structure","keywords":["polyhedra color"]},
  background: {"label":"Background","help":"The colour the scene is drawn on.","app":"Scene","keywords":["background"],"kind":"colour","ariaLabel":"Custom background colour","group":"scene.canvas","python":"background_color"},
  showBackground: {"label":"Show background","help":"Paint the background; off, the scene stands on the page that hosts it.","app":"Scene","keywords":["show background","transparent","no background"],"kind":"toggle","ariaLabel":"Paint the background","group":"scene.canvas"},
  projection: {"label":"Projection","help":"Perspective shrinks what is far away; orthographic draws it head-on at one scale.","ariaLabel":"Camera projection","group":"scene.camera","kind":"choice","app":"Scene","keywords":["projection"],"python":"camera_projection"},
  scroll: {"label":"Two fingers","help":"How the scene reads a scroll it takes, from a wheel or two fingers on a trackpad","ariaLabel":"What two fingers or a scroll over the scene do","group":"interaction.scroll","kind":"choice","app":"Settings › Interaction","keywords":["scroll"]},
  plainScroll: {"label":"Scroll","help":"Whose a plain scroll over the scene is","ariaLabel":"What a plain scroll over the scene does","group":"interaction.scroll","kind":"choice","app":"Settings › Interaction","keywords":["plain scroll"]},
  ctrlScroll: {"label":"Ctrl scroll","help":"What a scroll with Ctrl held does; a trackpad pinch does the same.","ariaLabel":"Ctrl Scroll","group":"interaction.scroll","kind":"choice","app":"Settings › Interaction","keywords":["ctrl scroll"]},
  altScroll: {"label":"Alt scroll","help":"What a scroll with Alt held does; off passes it on as a plain scroll.","ariaLabel":"Alt Scroll","group":"interaction.scroll","kind":"choice","app":"Settings › Interaction","keywords":["alt scroll"]},
  rotateAbout: {"label":"Rotate about","help":"What a drag turns the scene around","ariaLabel":"What a drag turns the scene about","group":"interaction.drag","kind":"choice","app":"Settings › Interaction","keywords":["rotate about"]},
  dragCellEdges: {"label":"Drag cell edges","help":"Pull an outer edge of the cell box out to repeat the cell that way; push it in to take one back","ariaLabel":"Drag the cell edges to repeat the cell","group":"interaction.drag","kind":"toggle","app":"Settings › Interaction","keywords":["drag cell edges","repeat","supercell"]},
  twist: {"label":"Twist to roll","help":"Turning two fingers spins the scene in the plane of the screen","ariaLabel":"Twist two fingers to roll the scene","group":"interaction.drag","kind":"toggle","app":"Settings › Interaction","keywords":["twist"]},
  axes: {"label":"Axes","help":"Choose the directions, position and size of the axis display.","app":"Scene","keywords":["axes"],"kind":"text","ariaLabel":"Axes"},
  showOutline: {"label":"Outline","help":"Draw a contour around each atom, so overlapping spheres stay apart","ariaLabel":"Outline the atoms","group":"scene.canvas","kind":"toggle","app":"Scene","keywords":["show outline"]},
  adaptiveResolution: {"label":"Lower resolution while moving","help":"Draw a turning or playing scene at a lower resolution when the card cannot keep up; off keeps every frame sharp.","ariaLabel":"Lower the resolution while the scene moves","group":"scene.canvas","kind":"toggle","app":"Scene","keywords":["resolution","blur","blurry","sharp","adaptive resolution","governor","density","quality"]},
  ambientOcclusion: {"label":"Ambient occlusion","help":"Darken the creases and contacts where surfaces hide light from one another","ariaLabel":"Ambient occlusion","group":"scene.canvas","kind":"toggle","app":"Scene","keywords":["ambient occlusion","ao","shadow"]},
  fog: {"label":"Depth fog","help":"How much of itself the back of the structure keeps; the haze thickens with depth rather than cutting off","ariaLabel":"Depth fog","group":"scene.canvas","kind":"slider","max":10,"step":0.05,"app":"Scene","keywords":["fog"]},
  spin: {"label":"Spin","help":"Turn the scene slowly about the vertical axis.","ariaLabel":"Spin the scene","group":"scene.camera","kind":"toggle","app":"Scene","keywords":["spin"],"python":"auto_spin"},
  rememberSettings: {"label":"Auto-save settings","help":"Save every setting as it is changed (fog, outlines, colours, the camera), so this structure reopens as you left it and new ones start that way","ariaLabel":"Remember viewer settings on this device","kind":"toggle","app":"Settings › Preferences","keywords":["remember settings"]},
  syncSettings: {"label":"Share across viewers","help":"Send a setting changed here to every other viewer that is open, and take theirs","ariaLabel":"Share settings across every open viewer","kind":"choice","app":"Settings › Preferences","keywords":["sync settings"]},
  imageScale: {"label":"Image scale","help":"How far the canvas is enlarged for a capture, and for that capture alone.","app":"Export","keywords":["image scale"],"kind":"slider","ariaLabel":"Image Scale"},
  imageTransparent: {"label":"Image transparent","help":"Leave the background out of the saved picture.","app":"Export","keywords":["image transparent"],"kind":"toggle","ariaLabel":"Image Transparent"},
  imageCrop: {"label":"Image crop","help":"Trim the saved picture to what the scene drew.","app":"Export","keywords":["image crop"],"kind":"toggle","ariaLabel":"Image Crop"},
  imageMargin: {"label":"Image margin","help":"The space a cropped picture keeps around what it drew.","app":"Export","keywords":["image margin"],"kind":"slider","ariaLabel":"Image Margin","python":"margin"},
  centerBox: {"label":"Center box","help":"Widen a cropped picture so the lattice box stands in its middle.","app":"Export","keywords":["center box"],"kind":"toggle","ariaLabel":"Center Box"},
  widgets: {"label":"Widgets","help":"The settings that stand on the scene as controls of their own, in order.","app":"Settings › Widgets","keywords":["widgets","pinned","shortcuts","controls on the scene"],"kind":"text","ariaLabel":"Settings shown on the scene"},
  panelOpen: {"label":"Panel open","help":"Open or close the settings panel.","app":"Scene","keywords":["panel open"],"kind":"toggle","ariaLabel":"Panel Open"},
  panelWidth: {"label":"Panel width","help":"The width of the floating settings panel, in pixels.","app":"Scene","keywords":["panel width"],"kind":"slider","ariaLabel":"Panel Width"},
  showPanelToggle: {"label":"Panel button","help":"Show the button that reopens this panel","ariaLabel":"Show the panel toggle","group":"scene.canvas","kind":"toggle","app":"Scene","keywords":["show panel toggle"]},
  showTitle: {"label":"Show title","help":"Draw the scene title on the picture.","app":"Scene","keywords":["show title"],"kind":"toggle","ariaLabel":"Show the scene title","group":"scene.title"},
  showChrome: {"label":"Show chrome","help":"Show the viewer controls over the picture.","app":"Scene","keywords":["show chrome"],"kind":"toggle","ariaLabel":"Show Chrome"},
  chromeOnHover: {"label":"Controls on hover","help":"Fade the viewer's buttons out until the pointer is over the picture.","app":"Scene","keywords":["controls on hover","hide buttons","fade","hover"],"kind":"toggle","ariaLabel":"Show the controls only on hover","group":"scene.canvas"},
  frameBesidePanel: {"label":"Frame beside panel","help":"Move the picture into the free space beside the open panel.","app":"Scene","keywords":["frame beside panel","panel","move aside","free space","centre"],"kind":"toggle","ariaLabel":"Frame the scene beside the open panel","group":"scene.canvas"},
} satisfies Record<keyof Settings, SettingDefinition>;

export const settingEntries = Object.entries(SETTINGS_REGISTRY).map(([key, value]) => ({ key: key as keyof Settings, ...value }));
export function matchingSettings(query: string) {
  const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return settingEntries.filter((entry) => {
    const text = [entry.key, entry.label, entry.help, entry.app, ...entry.keywords, ...Object.values((entry as SettingDefinition).members ?? {}).flatMap((member) => [member.label, member.help])].join(" ").toLocaleLowerCase();
    return words.every((word) => text.includes(word));
  });
}

/** The setting's one Python keyword: the registry's `python`, or the key in snake case. */
/**
 * The setting a name means, whichever name it was given by: its own key (`stickRadius`), its Python name
 * (`background_color`), or the mechanical snake_case spelling (`stick_radius`, `background`). Null for no setting.
 */
export function settingByName(name: string): keyof Settings | null {
  if (name in SETTINGS_REGISTRY) return name as keyof Settings;
  return SETTING_BY_NAME.get(name) ?? null;
}

const SETTING_BY_NAME: ReadonlyMap<string, keyof Settings> = new Map(
  (Object.keys(SETTINGS_REGISTRY) as (keyof Settings)[]).flatMap((key) => [
    [pythonName(key), key] as const,
    [key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`), key] as const,
  ]),
);

export function pythonName(key: keyof Settings): string {
  const definition: SettingDefinition = SETTINGS_REGISTRY[key];
  return definition.python ?? key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
}
