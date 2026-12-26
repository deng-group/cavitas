import { useEffect, useState } from "react";
import { installedRunner, useInstalled, type InstalledFeature } from "../../feature/installed";
import { useRuntime } from "../../state/runtime";
import { Button, Note, Section, Toggle } from "../../ui/controls";
import { notifyFailure } from "../../ui/Notice";
import { Fold } from "../../ui/Fold";

/** The installed features, each with its switch and, opened, what it is and Remove (`spec/engine/extensions.md`). */
export function FeaturesTab() {
  const listed = useInstalled((state) => state.listed);
  const hint = useInstalled((state) => state.provider?.hint);
  useEffect(() => { void installedRunner()?.sync().catch(() => {}); }, []);
  if (!listed) return null;
  if (!listed.length) return <Note>No feature is installed. {hint}</Note>;
  return listed.map((feature) => <FeatureRow key={feature.id} feature={feature} />);
}

/** A change asked of the host, one at a time; what refuses it is said. */
function useChange(): [boolean, (change: () => Promise<void> | undefined) => void] {
  const runtime = useRuntime();
  const [working, setWorking] = useState(false);
  const change = (work: () => Promise<void> | undefined) => {
    setWorking(true);
    void Promise.resolve(work()).catch((error: Error) => notifyFailure(error.message, runtime)).finally(() => setWorking(false));
  };
  return [working, change];
}

function FeatureRow({ feature }: { feature: InstalledFeature }) {
  const { id, name, on } = feature;
  const [working, change] = useChange();
  return (
    <div data-installed={id} data-python="feature" aria-busy={working || undefined}>
      <Fold
        id={`installed:${id}`}
        title={name}
        control={<Toggle checked={on} ariaLabel={name} disabled={working} onChange={(value) => change(() => installedRunner()?.turn(id, value))} />}
      >
        <InstalledDetails id={id} />
      </Fold>
      {on && <InstalledTrouble id={id} />}
    </div>
  );
}

/** Why an installed feature does not run, or not in its new version. */
export function InstalledTrouble({ id }: { id: string }) {
  const trouble = useInstalled((state) => state.troubles[id]);
  return trouble && <p role="alert" className="pb-1 text-[12px] leading-[1.45] text-danger">{trouble}</p>;
}

/** What an installed feature is, and its Remove, which one that runs from its own folder has not; nothing for one this page was given otherwise. */
export function InstalledDetails({ id }: { id: string }) {
  const feature = useInstalled((state) => (state.provider?.manages ? state.listed?.find((each) => each.id === id) : undefined));
  const [asking, setAsking] = useState(false);
  const [working, change] = useChange();
  if (!feature) return null;
  return (
    <Section>
      {feature.adds && <Note>{feature.adds}</Note>}
      <Note>Version {feature.version}, {feature.author ? `by ${feature.author}` : "author not given"}</Note>
      {!feature.folder && <div className="flex gap-2" data-python="feature">
        {asking ? (
          <>
            <Button variant="solid" className="flex-1" disabled={working} onClick={() => change(() => installedRunner()?.remove(id))}>Remove {feature.name}</Button>
            <Button variant="outline" className="flex-1" disabled={working} onClick={() => setAsking(false)}>Cancel</Button>
          </>
        ) : (
          <Button variant="outline" className="flex-1" onClick={() => setAsking(true)}>Remove</Button>
        )}
      </div>}
    </Section>
  );
}
