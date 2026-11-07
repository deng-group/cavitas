/**
 * This machine's device profile in the Cache tab (`spec/rendering/device-profile.md`): which device, when it was
 * measured, and a button that measures it again now, with the step it is on.
 */
import { useEffect, useState } from "react";
import { Button, Note } from "../ui/controls";
import { profileOf } from "../viewer/points/device-profile";
import { measureDevice, thisDevice } from "../viewer/points/device-run";
import { useRuntime } from "../state/runtime";

export function DeviceRow() {
  const runtime = useRuntime();
  const [device, setDevice] = useState<string | null | undefined>(undefined);
  const [measured, setMeasured] = useState<string | null>(null);
  const [step, setStep] = useState<{ step: number; steps: number } | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  useEffect(() => {
    void thisDevice().then((key) => {
      setDevice(key);
      setMeasured(key ? profileOf(key)?.measured ?? null : null);
    });
  }, []);
  const measure = async () => {
    setSaid(null);
    setStep({ step: 0, steps: 1 });
    try {
      const { profile, sent } = await measureDevice(runtime, (now) => setStep({ step: now.step, steps: now.steps }));
      setMeasured(profile.measured);
      setSaid(sent.ok ? `Kept for every viewer on this machine, in ${sent.path}.` : `Kept in this browser only: ${sent.error}.`);
    } catch (error) {
      setSaid(`Not measured: ${(error as Error).message}.`);
    } finally {
      setStep(null);
    }
  };
  if (device === undefined) return null;
  return (
    <div className="grid gap-1 pt-4" data-cache="device">
      <span className="text-[13px] text-ink">This device</span>
      <span className="text-[11px] text-ink-faint" data-cache="device-key">{device ?? "No WebGPU adapter in this browser"}</span>
      {device && (
        <span className="text-[11px] text-ink-faint">
          {measured ? `Measured ${new Date(measured).toLocaleString()}; large scenes draw with its fastest layout` : "Not measured yet; large scenes draw with the default layout"}
        </span>
      )}
      {device && (
        <Button variant="outline" className="mt-1 w-full" disabled={step !== null} onClick={() => void measure()}>
          {step ? `Measuring… ${step.step} of ${step.steps}` : measured ? "Measure again" : "Measure"}
        </Button>
      )}
      {said && <Note>{said}</Note>}
    </div>
  );
}
