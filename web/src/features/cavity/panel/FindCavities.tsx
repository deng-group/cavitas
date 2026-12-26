import { Search } from "lucide-react";
import { ui, useScene } from "../../../feature/ui";
import { useCanSearch, useCavitySearch } from "./context";

const { Button, Row, Toggle } = ui;

/**
 * What a scene with no cavities offers instead of a list.
 *
 * Both tabs reach a point where there is nothing to draw and something to say
 * about it, and the sentence is the same on each: this scene was handed no
 * cavities, and here is the one press that finds them. Saying it twice in two
 * wordings is how the two tabs would come to disagree about what the button
 * does, so it is said once, here, and used in two arrangements.
 *
 * On the cavity tab the two sit together, because the tab is otherwise empty.
 * On the structure tab the press goes on the section's own header, in the place
 * the marker opacity sits once there is one — a section that has nothing to
 * show says so where it would otherwise say how much, and a header that read
 * "none" was a value nobody could act on. The sentence stays inside the
 * section, for whoever opens it to find out what "none" meant.
 *
 * The press is offered only when there is a session to ask. A page saved to
 * disk keeps the sentence and loses the button, which is honest about what that
 * page is: a picture of a scene, with nothing behind it that can compute.
 */

/**
 * The press itself, for a header or for a body. Nothing when nothing can search.
 *
 * The numbers beside it are what make this the second half of a two-step
 * control: they are set, and then they are pressed for. The label says which of
 * the two presses this is, because "Search again" with nothing moved and
 * "Recalculate" with a number moved are different claims about what is going to
 * come back.
 */
export function FindCavitiesButton({
  minRadius,
  minSeparation,
}: { minRadius?: number; minSeparation?: number } = {}) {
  const offered = useCanSearch();
  const running = useCavitySearch((state) => state.running);
  const run = useCavitySearch((state) => state.run);
  const found = useScene((state) => state.document.cavities.length > 0);
  const search = useScene((state) => state.document.search);
  const accuracy = useScene((state) => state.settings.cavityAccuracy);
  if (!offered) return null;
  const changed = (asked: number | undefined, ran: number | undefined) =>
    typeof asked === "number" && (ran === undefined || Math.abs(asked - ran) > 0.001);
  const moved =
    changed(minRadius, search?.probeRadius) || changed(minSeparation, search?.minSeparation) ||
    (search !== null && search !== undefined && (search.accuracy ?? "exact") !== accuracy);
  const label = running
    ? "Searching"
    : moved
      ? "Recalculate"
      : found
        ? "Search again"
        : "Find cavities";
  return (
    <Button
      onClick={() => run({ minRadius, minSeparation })}
      variant="outline"
      disabled={running}
      aria-label={
        moved
          ? "Search this structure again with the numbers above, in the session that opened this viewer"
          : found
            ? "Run the search again over this structure, in the session that opened this viewer"
            : "Find this structure's cavities in the session that opened this viewer"
      }
    >
      <Search size={12} strokeWidth={2} aria-hidden />
      {label}
    </Button>
  );
}

/**
 * The same press, standing instead of sitting: every scene that opens with no
 * cavities is searched as it opens.
 *
 * It is a setting rather than a second button because what it answers is "do
 * this from now on" — stepping a set of twenty and pressing Find cavities
 * twenty times is the case it exists for. It is off until somebody says so,
 * because the search runs in their session rather than in this page: half a
 * second of a kernel per member, spent unasked, is not a default anyone chose.
 *
 * What it turns on is one search per scene, and in a sequence whose framework
 * moves one more per frame to follow the cavities through them, run side by
 * side in the session's worker processes. See `searchUnasked`
 * for the three guards that hold — once per member, never while one is in
 * flight, never a retry after a refusal — and `cavitas.queries.SearchQueue` for
 * the bound on the far end, which is what makes a page that is left on it
 * unable to swamp the session it is asking.
 */
export function FindCavitiesAlways() {
  const on = useScene((state) => state.settings.findCavitiesOnOpen);
  const patch = useScene((state) => state.patch);
  if (!useCanSearch()) return null;
  return (
    <Row settingKey="findCavitiesOnOpen"
      label="Auto search"
      hint="Find the cavities of every scene that arrives without them, one search per member, and follow them through the frames of a sequence whose framework moves, in the session that opened this viewer"
      info="Searches every scene that opens without cavities, once each, in your session. In a sequence whose framework moves, every frame is searched too, so each marker is drawn where its cavity is on the frame on screen."
    >
      <Toggle
        checked={on}
        onChange={(findCavitiesOnOpen) => patch({ findCavitiesOnOpen })}
        ariaLabel="Search every scene that opens without cavities"
      />
    </Row>
  );
}

/** Why there is nothing here, and what the last search said if one failed. */
export function NoCavities() {
  const running = useCavitySearch((state) => state.running);
  const failed = useCavitySearch((state) => state.failed);
  const offered = useCanSearch();
  return (
    <div className="grid gap-1 py-1">
      <p className="text-xs leading-relaxed text-ink-muted">
        This scene was handed no cavities.{" "}
        {offered ? <>Search this structure for them, or pass the result of </> : <>Hand the result of </>}
        <code className="font-mono text-ink">analyze_cavities</code>
        {offered ? <> to the viewer.</> : <> to the viewer and each one is drawn as a marker here.</>}
      </p>
      {running && (
        <p className="text-[11px] leading-snug text-ink-faint">
          A hundred-atom cell takes about a third of a second.
        </p>
      )}
      {failed && !running && <p className="text-[11px] leading-snug text-ink-faint">{failed}</p>}
    </div>
  );
}

/** Both together, for a tab with nothing else on it. */
export function FindCavities() {
  return (
    <div className="grid justify-items-stretch gap-2 py-3">
      <NoCavities />
      <div className="justify-self-start">
        <FindCavitiesButton />
      </div>
      <FindCavitiesAlways />
    </div>
  );
}
