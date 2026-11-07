import { useEffect, useState } from "react";
import { useScene } from "../state/store";
import { admitted } from "../viewer/shapes";
import { Note, Row, SliderRow } from "../ui/controls";
import { Fold } from "../ui/Fold";
import { NumberField } from "../ui/NumberField";
import { FindCavitiesAlways, FindCavitiesButton } from "./FindCavities";

/**
 * Which cavities are drawn, and which of them are the same cavity.
 *
 * Two numbers, and neither of them is a search. The search has been paid for
 * already; what is left are the two questions its answer can still be asked.
 *
 * **Free radius** is the radius of the largest sphere that sits at a cavity's
 * centre without crossing a van der Waals surface, so a floor on it is a probe:
 * raising it to 1.65 A leaves the cavities that admit a CO2. At or above the
 * floor the search already ran at, moving it filters the answer that was paid
 * for, and that is exact rather than approximate — the search drops undersized
 * candidates before it merges the rest, and merges them largest first, so
 * nothing that survives this floor depended on anything below it, and every
 * cavity keeps the radius, the position and the label it was given.
 *
 * **Top k** keeps the biggest few and holds the rest back, which is the
 * question `analyze_cavities(top_k=...)` answers at the search. Asking it here
 * costs nothing — the cavities are already ranked by free radius, so this is a
 * cut over an answer that has been paid for — and it is a field rather than a
 * slider because the number is a count somebody arrives with ("show me the
 * three I am writing about") rather than one they hunt for by dragging. Zero is
 * every cavity and is the default: a picture that quietly drew five of eight
 * would disagree with the analysis printed beside it.
 *
 * **Tolerance** is how close two cavities have to sit, under the framework's own
 * symmetry, to be one family rather than two. It decides every label in the
 * list — `A1 A2 B1 …` at one value and `A1 B1 C1 …` at another, for the same
 * cavities in the same places — and it decides nothing else. No default can
 * answer it, because it is a property of the material: a cell relaxed with
 * guests in it is read as P1 until the tolerance is a third of an angstrom, and
 * its cavities then arrive as one family each with the letters ranking them by
 * size rather than grouping them. `cavitas.cavity.scan` measures the ladder.
 *
 * **It moves without a search, because the search does not depend on it.** The
 * cavities, their radii and their positions are the same at every tolerance;
 * only the partition over them moves. So Python computes every grouping while
 * it is building the scene — about five milliseconds a rung — and ships the
 * ladder in the document, and this row walks it. That is why it answers
 * instantly, why a page saved to disk answers too, and why the field snaps to a
 * rung rather than taking any number: what is on the ladder is what was
 * measured, and a number between two rungs would be a claim nobody checked.
 *
 * **The press is for the one thing no number here can do.** Nothing below the
 * floor the search ran at was ever refined, so no slider brings it back; that,
 * and a scene handed no cavities at all, is the whole of what a search is for
 * now, and the button is not drawn when there is nothing for it to find. The
 * merge distance the search accepted candidates at is not on this panel: it is
 * an argument to `find_cavities`, and moving it is a different search rather
 * than a different reading of this one.
 *
 * It is a section of the Cavities tab, because what it decides is which
 * cavities there are to list. The Structure tab, which decides how each one is
 * drawn, carries a `SectionLink` to it rather than a second copy: one number
 * that two tabs can reach is one number, and two would drift.
 */
export function CavityProbe() {
  const document = useScene((state) => state.document);
  const settings = useScene((state) => state.settings);
  const patch = useScene((state) => state.patch);
  const rung = useScene((state) => state.rung);
  const setRung = useScene((state) => state.setRung);

  const searched = document.search?.probeRadius ?? 0;
  // The floor the panel is asking for. It starts at the one the search ran at
  // rather than at the setting's own zero: a scene that was searched at 0.30 Å
  // is not a scene with no floor, and a control that opened saying it was would
  // be reporting the default instead of the document.
  const [floor, setFloor] = useState(Math.max(settings.cavityProbeRadius, searched));
  useEffect(() => setFloor(Math.max(settings.cavityProbeRadius, searched)), [searched]);
  const largest = document.cavities.reduce((most, cavity) => Math.max(most, cavity.radius), 0);
  const kept = admitted(document.cavities, settings).length;
  const held = document.cavities.length - kept;
  const below = floor < searched - 0.001;

  const rungs = document.grouping?.rungs ?? [];
  const ladder = rungs.map((step) => step.symprec);
  const tolerance = rungs[rung]?.symprec ?? ladder[0] ?? 0;
  const families = rungs[rung]?.families.length ?? 0;

  return (
    <Fold
      id="cavity.probe"
      title="Probe"
      // Nothing when nothing is held back: the header is for a value, and
      // "every cavity" is the absence of one said out loud, on a fold that is
      // in that state until somebody moves a control.
      value={held > 0 ? `${kept} of ${document.cavities.length}` : undefined}
    >
      <SliderRow settingKey="cavityProbeRadius"
        label="Free radius"
        hint="The radius of the smallest sphere a cavity has to admit; above the floor the search ran at, moving it filters that answer and no cavity changes its size, its place or its label"
        unit="Å"
        value={floor}
        onChange={(cavityProbeRadius) => {
          setFloor(cavityProbeRadius);
          patch({ cavityProbeRadius });
        }}
        min={0}
        max={Math.max(largest, searched + 0.1)}
        step={0.05}
      />
      <Row settingKey="cavityTopK"
        info="Draw only the k largest cavities. Nothing is searched again; 0 keeps every one."
      >
        <NumberField
          value={settings.cavityTopK}
          onChange={(cavityTopK) => patch({ cavityTopK })}
          min={0}
          max={document.cavities.length}
          decimals={0}
          ariaLabel="How many of the largest cavities to keep"
          className="w-16"
        />
      </Row>
      {ladder.length > 1 && (
        <div data-python="cavity-tolerance"><SliderRow
          label="Tolerance"
          hint="How close two cavities sit under the framework's own symmetry before they are one family; it decides the labels, nothing else, and it needs no search"
          unit="Å"
          value={tolerance}
          onChange={(value) => setRung(ladder.indexOf(value))}
          steps={ladder}
          step={0.01}
          decimals={4}
        /></div>
      )}
      {(below || document.cavities.length === 0) && (
        <div className="justify-self-start pt-1.5">
          <FindCavitiesButton minRadius={floor} minSeparation={document.search?.minSeparation} />
        </div>
      )}
      <FindCavitiesAlways />
      <Note>
        {below ? (
          <>
            Never measured below {searched.toFixed(2)} Å
            {document.search?.guest ? ` for ${document.search.guest}` : ""} — recalculate.
          </>
        ) : (
          <>
            {families} {families === 1 ? "family" : "families"} at this tolerance, over{" "}
            {document.cavities.length} {document.cavities.length === 1 ? "cavity" : "cavities"}
            {held > 0 ? `, ${held} held back` : ""}.
          </>
        )}
      </Note>
    </Fold>
  );
}
