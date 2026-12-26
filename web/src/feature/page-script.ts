/**
 * A feature's script run from its text, for a page that cannot import a file: a notebook's frame has no address of its own,
 * and VS Code's lets in scripts written into the page alone. Python takes the module's exports off and ends it with a call
 * that hands them over (`cavitas/features/script.py`).
 */
const page = window as unknown as { __CAVITAS_FEATURE__?: (address: string, module: unknown) => void };
let last: Promise<unknown> = Promise.resolve();

/** What the module at `address` exports, once it has run; one script runs at a time, so an error is told of the right one. */
export function runPageScript(text: string, address: string): Promise<unknown> {
  const run = last.then(() => runNow(text, address));
  last = run.catch(() => {});
  return run;
}

function runNow(text: string, address: string): Promise<unknown> {
  const script = document.createElement("script");
  script.type = "module";
  script.textContent = text;
  return new Promise((resolve, reject) => {
    const failed = (event: ErrorEvent) => {
      if (event.filename && event.filename !== document.URL && !event.filename.endsWith(address)) return;
      event.preventDefault();
      end(() => reject(new Error(`${event.message.replace(/^Uncaught |Failed to execute '\w+' on '\w+': /g, "")}${event.lineno ? ` (line ${event.lineno} of ${address.split("/").slice(3).join("/")})` : ""}`)));
    };
    const refused = (event: SecurityPolicyViolationEvent) => {
      if (event.effectiveDirective.startsWith("script-src")) end(() => reject(new Error("this page lets no script be added to it")));
    };
    const end = (done: () => void) => {
      window.removeEventListener("error", failed);
      document.removeEventListener("securitypolicyviolation", refused);
      script.remove();
      delete page.__CAVITAS_FEATURE__;
      done();
    };
    page.__CAVITAS_FEATURE__ = (from, module) => { if (from === address) end(() => resolve(module)); };
    window.addEventListener("error", failed);
    document.addEventListener("securitypolicyviolation", refused);
    document.head.append(script);
  });
}
