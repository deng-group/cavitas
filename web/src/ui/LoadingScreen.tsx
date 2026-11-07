/** The page before its scene: the loading spinner at the viewport's centre, with the stage and how far along it is. */
import { LoadingSpinner, progressSaid } from "../panels/Buffering";
import { useLoading } from "../state/loading";

export function LoadingScreen() {
  const { said, done, total, unit, failed, finished } = useLoading();
  const amount = done !== undefined && total ? unit === "MB"
    ? `${(done / 1e6).toFixed(done < 1e7 ? 1 : 0)} of ${(total / 1e6).toFixed(total < 1e7 ? 1 : 0)} MB · ${progressSaid(done / total)}`
    : `${done} of ${total}` : null;
  return (
    <div className="loading-screen" role="status" aria-live="polite">
      <div className="loading-screen-view">
        {failed || finished ? null : <LoadingSpinner />}
        <p className="loading-screen-said">{said}</p>
        {amount ? <p className="loading-screen-amount">{amount}</p> : null}
        {failed ? <p className="loading-screen-failed">{failed}</p> : null}
      </div>
      <div className="loading-screen-panel" aria-hidden />
    </div>
  );
}
