

import { useScene } from "../../state/store";

import { poseIsEdited } from "../../state/pose-records";
import { drawnCells } from "../../lib/cells";

import { declinedBy, declinedShown, describePolyhedraRule } from "../../viewer/shapes";

import { sitesOf } from "../../document/sites";
import { polyhedraOf } from "../../document/polyhedra";

import { presetName } from "./StructureSizes";

import { percent, pairName, AXES } from "./StructureGeometry";
export function useStructureState() {

  const settings = useScene((state) => state.settings);

  const patch = useScene((state) => state.patch);

  const setPartStyle = useScene((state) => state.setPartStyle);

  const setRepeat = useScene((state) => state.setRepeat);

  const openBox = useScene((state) => state.openBox);

  const openCut = useScene((state) => state.openCut);

  const document = useScene((state) => state.document);

  const poses = useScene((state) => state.poses);

  const resetAllPoses = useScene((state) => state.resetAllPoses);

  const cells = drawnCells(document.lattice, settings.repeat, settings.periodicOpacity);

  const polyhedra = polyhedraOf(document);

  const polyhedraRule = describePolyhedraRule(polyhedra);

  const cavities = document.cavities.length;

  // Which elements each size readout has to name. A guest's atoms are sites of
  // the structure like any other, so the two lists are the one site list split
  // by whether the site is a guest's.
  const isGuest = new Set(document.guestIndices);

  const symbols = sitesOf(document).symbols();

  const frameworkElements = symbols.filter((_symbol, index) => !isGuest.has(index));

  const guestElements = symbols.filter((_symbol, index) => isGuest.has(index));

  const scenePreset = presetName(settings.atomRadii, settings.atomScale, settings.stickRadius);

  const hasGuests = document.guests.length > 0;

  // What the bonding rule turned down, and what of it is on screen. A scene
  // written before version 5 carries no answer at all, which is a different
  // statement from a scene where nothing came close, and reads as one.
  const declined = document.declined;

  const dashed = declinedShown(document, settings);

  const envelope = document.declinedEnvelope ?? 0.25;

  const declinedSummary = !declined
    ? "This scene was written before declined contacts were recorded."
    : declined.length === 0
      ? `No pair came within ${percent(envelope)} of a cutoff it failed to clear.`
      : `${dashed.length} of ${declined.length} within ${percent(envelope)} dashed. `
        + `Nearest: ${pairName(document, declined[0])} at ${declined[0].length.toFixed(3)} Å, `
        + `${percent(declinedBy(declined[0]))} past ${declined[0].cutoff.toFixed(3)} Å.`;

  const edited = document.guests.filter((guest) => poseIsEdited(document, poses, guest.label));

  const shape = AXES.map(({ key }) => settings.repeat[key].count).join("×");
return { settings, patch, setPartStyle, setRepeat, openBox, openCut, document, poses, resetAllPoses, cells, polyhedra, polyhedraRule, cavities, isGuest, symbols, frameworkElements, guestElements, scenePreset, hasGuests, declined, dashed, envelope, declinedSummary, edited, shape };
}
