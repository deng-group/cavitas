import { useLayoutEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { useRuntime } from "../../state/runtime";
import { useScene } from "../../state/store";
import { pickedPoints, usePicked, type PickedAtom } from "../../state/picked";
import { frameCoordinates, sceneFrames, usePlayback } from "../../state/playback";
import { positionsFor } from "../../state/pose-records";
import { formatMeasurement, measure } from "../../lib/measure";
import { findAtoms } from "../../lib/query";
import { describeAtoms } from "../../lib/describe-atoms";
import { frameCount, frameIndex, framesInScene } from "../../state/frame-list";
import { CopyButton } from "../../ui/CopyButton";
import { watchPicked } from "../../viewer/PickMarks";
import { Button, IconButton, Note, Row, Section, TextField, Toggle } from "../../ui/controls";
import { sitesOf } from "../../document/sites";

/** How many picked atoms the list names one by one before it counts the rest. */
const LISTED = 40;

const WORDS = (
  <>
    <code>O</code> an element · <code>12</code> or <code>3-10</code> atoms by index · <code>guest</code>,{" "}
    <code>framework</code>, <code>all</code>, <code>selected</code> · <code>O, 12</code> either ·{" "}
    <code>O and guest</code> both · <code>not H</code> · <code>within 3 of 12</code> (Å, nearest image) ·{" "}
    <code>bonded to 12</code>. Parentheses group.
  </>
);

/**
 * Atoms picked by hand or found by a few words, and what they measure.
 *
 * Built the way ASE's GUI, PyMOL and Mol* read a selection: the atoms are kept
 * in the order they were picked, and two of them are a distance, three an
 * angle, four a dihedral. A click picks only while this tab is open, so the
 * scene is never selected into by a hand that only meant to turn it.
 *
 * Its other job is to say which atoms these are to someone who cannot see the
 * screen: Copy writes them as text an agent can read (`lib/describe-atoms.ts`).
 *
 * SELECTION ONLY. Nothing here moves, deletes, adds or retypes an atom, and
 * that is deliberate rather than missing (`spec/panel/selection-tab.md`, "Not
 * yet"): the user asked for a tab that describes atoms before one that edits
 * them, and an edit made here would have to reach the scene document, every
 * frame of a run, `to_pymatgen` and the saved files together, which is its own
 * piece of work. Editing selected atoms ships later. Do not add an edit action
 * to this tab without that spec being changed first. (A guest's pose is still
 * edited where it always was, on its cavity's page.)
 */
export function SelectionTab() {
  const atoms = usePicked((state) => state.atoms);
  return (
    <div data-python="selection" className="contents">
      {atoms.length === 0 ? (
        <Section>
          <Note>
            Click an atom to pick it. Shift-click adds another, or takes one back; a click on empty space clears.
            Two atoms give a distance, three an angle, four a dihedral, in the order picked.
          </Note>
        </Section>
      ) : (
        <>
          {atoms.length >= 2 && atoms.length <= 4 && <Measured atoms={atoms} />}
          <Picked atoms={atoms} />
        </>
      )}
      <Adding />
      <Find />
    </div>
  );
}

/** What two to four atoms measure, following the picture as it moves. */
function Measured({ atoms }: { atoms: PickedAtom[] }) {
  const runtime = useRuntime();
  const lattice = useScene((state) => state.document.lattice);
  const value = useRef<HTMLElement>(null);
  const note = useRef<HTMLParagraphElement>(null);
  const kind = (["distance", "angle", "dihedral"] as const)[atoms.length - 2];

  // Written straight into the two lines, so a frame playing does not render
  // the tab again; the text is only touched when it reads differently.
  useLayoutEffect(
    () =>
      watchPicked(runtime, (position) => {
        const measured = measure(pickedPoints(atoms, runtime, position), lattice);
        if (!measured) return;
        const text = formatMeasurement(measured);
        if (value.current && value.current.textContent !== text) value.current.textContent = text;
        const nearest = measured.nearest
          ? `Nearest image ${measured.nearest.distance.toFixed(3)} Å, the second atom moved ${measured.nearest.shift.join(" ")}`
          : "";
        if (note.current && note.current.textContent !== nearest) note.current.textContent = nearest;
      }),
    [runtime, atoms, lattice],
  );

  return (
    <Section>
      <dl className="grid grid-cols-[1fr_auto] items-baseline gap-x-4">
        <dt className="text-ink-muted">{kind === "distance" ? "Distance" : kind === "angle" ? "Angle" : "Dihedral"}</dt>
        <dd ref={value} className="font-mono text-[13px] tabular-nums text-ink" data-measure={kind} />
      </dl>
      <p ref={note} className="text-[11px] leading-snug text-ink-faint empty:hidden" data-nearest="" />
    </Section>
  );
}

/** The picked atoms, in order, each with a way to take it back, and a way to copy them all. */
function Picked({ atoms }: { atoms: PickedAtom[] }) {
  const runtime = useRuntime();
  const sites = sitesOf(useScene((state) => state.document));
  const remove = usePicked((state) => state.remove);
  const clear = usePicked((state) => state.clear);
  // Read at the press, so the text says where the atoms stand on the frame on
  // screen then, not on the one this list last rendered with.
  const describe = () => {
    const { document, title } = useScene.of(runtime).getState();
    const points = pickedPoints(atoms, runtime);
    return describeAtoms({
      document,
      title,
      frame: framesInScene(runtime) ? { index: frameIndex(runtime), count: frameCount(runtime) } : undefined,
      atoms: atoms.map((atom, index) => ({ site: atom.site, image: atom.image, at: points[index] })),
    });
  };
  const indices = `sites = [${[...new Set(atoms.map((atom) => atom.site))].join(", ")}]`;
  return (
    <Section>
      <div className="touch-row flex min-h-7 items-center justify-between gap-1">
        <span className="mr-auto text-[11px] text-ink-faint" data-picked-count={atoms.length}>
          {atoms.length === 1 ? "1 atom" : `${atoms.length} atoms`}
        </span>
        <CopyButton
          text={describe}
          title="Copy these atoms as text: index, element, position, bonds, and what they measure"
          done={atoms.length === 1 ? "1 atom copied" : `${atoms.length} atoms copied`}
        />
        <Button onClick={clear}>Clear</Button>
      </div>
      <code className="select-all break-all font-mono text-[11px] text-ink-muted" data-indices="">
        {indices}
      </code>
      <ol className="grid gap-0.5">
        {atoms.slice(0, LISTED).map((atom, index) => (
          <li
            key={`${atom.site}:${atom.image.join(",")}`}
            className="touch-row flex min-h-7 items-center gap-2 font-mono text-[11px] tabular-nums"
            data-site={atom.site}
          >
            <span className="w-5 text-right text-ink-faint">{index + 1}</span>
            <span className="w-6 text-ink">{atom.site < sites.length ? sites.symbol(atom.site) : undefined}</span>
            <span className="text-ink-muted">#{atom.site}</span>
            {atom.image.some((value) => value !== 0) && (
              <span className="text-ink-faint" aria-description="The drawn copy's cell, in lattice vectors">
                cell {atom.image.join(" ")}
              </span>
            )}
            <IconButton title={`Take back ${atom.site < sites.length ? sites.symbol(atom.site) : undefined} #${atom.site}`} onClick={() => remove(index)} size={22} className="ml-auto">
              <X size={12} strokeWidth={2} aria-hidden />
            </IconButton>
          </li>
        ))}
      </ol>
      {atoms.length > LISTED && <Note>and {atoms.length - LISTED} more.</Note>}
    </Section>
  );
}

/** Every tap adds: shift for a hand that has no keyboard. */
function Adding() {
  const adding = usePicked((state) => state.adding);
  const setAdding = usePicked((state) => state.setAdding);
  return (
    <Section>
      <Row label="Add on tap" hint="Every click or tap adds an atom or takes it back, as shift-click does">
        <Toggle checked={adding} onChange={setAdding} ariaLabel="Add on tap" />
      </Row>
    </Section>
  );
}

/** A few words that name atoms; Enter replaces the selection with what they match. */
function Find() {
  const runtime = useRuntime();
  const [text, setText] = useState("");
  const [said, setSaid] = useState<{ error: boolean; text: string } | null>(null);

  const run = () => {
    const { document, poses } = useScene.of(runtime).getState();
    const picked = usePicked.of(runtime).getState();
    const result = findAtoms(text, {
      document,
      // `within` measures the frame the scene rests on.
      positions: () =>
        sceneFrames(runtime)
          ? frameCoordinates(usePlayback.of(runtime).getState().index, undefined, runtime)
          : positionsFor(document, poses),
      selected: picked.atoms.map((atom) => atom.site),
    });
    if ("error" in result) {
      setSaid({ error: true, text: result.error });
      return;
    }
    picked.set(result.sites.map((site) => ({ site, image: [0, 0, 0], offset: [0, 0, 0] })));
    setSaid({ error: false, text: result.sites.length === 1 ? "1 atom" : `${result.sites.length} atoms` });
  };

  return (
    <Section>
      <Row label="Find" info={WORDS}>
        <span />
      </Row>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          run();
        }}
      >
        <TextField
          value={text}
          onChange={(value) => {
            setText(value);
            setSaid(null);
          }}
          ariaLabel="Find atoms"
          placeholder="O and within 3 of 12"
          className="w-full"
        />
      </form>
      {said && (
        <p
          className={`text-[11px] leading-snug ${said.error ? "text-danger" : "text-ink-faint"}`}
          role={said.error ? "alert" : undefined}
          data-found=""
        >
          {said.text}
        </p>
      )}
    </Section>
  );
}
