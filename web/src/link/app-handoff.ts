/**
 * A notebook's link, handed to the cavitas app (`spec/desktop/app.md`, "Notebook links open in the app").
 *
 * The notebook opens a linked view as a page its session serves on loopback, `http://127.0.0.1:<port>/cavitas-<ten hex
 * digits>/`, the prefix saying the page is cavitas's, and a browser cannot give an `http` link to another program. So
 * the page offers itself to the app first, as a meeting link offers itself to its own app: it asks the system to open
 * `cavitas-view://open?url=<this page>`. The app, if it is installed, comes forward, reads the scene from the
 * session's `data` route and opens it as a tab it draws with its own logic. The browser tab then says so and keeps
 * nothing live; "Show here instead" draws the view here after all. With no app to answer, nothing comes forward, and
 * the view is drawn here as it always was.
 */

/** The scheme the app answers. */
export const APP_SCHEME = "cavitas-view";
/** The mark on a page asked to stay in the browser. */
export const BROWSER_MARK = "cavitas-browser";
/** How long the page waits for the app to come forward before it draws the view here. */
export const APP_WAIT_MS = 2500;

interface Place {
  href: string;
  protocol: string;
  hostname: string;
  search: string;
}

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);
/** A session's page: its name, `cavitas-` and ten hex digits, is the whole path. */
const SESSION_PATH = /^\/cavitas-[0-9a-f]{10}\/?$/;

/**
 * The link that hands this page to the app, or null when the page is to be drawn here: it was not served by a
 * session on loopback, or it was asked to stay in the browser.
 */
export function appLink(place: Place, linked: { base?: string } | undefined): string | null {
  if (!linked?.base || place.protocol !== "http:" || !LOOPBACK.has(place.hostname)) return null;
  if (!SESSION_PATH.test(new URL(place.href).pathname)) return null;
  const marks = new URLSearchParams(place.search);
  if (marks.has(BROWSER_MARK)) return null;
  const page = place.href.split(/[?#]/)[0];
  return `${APP_SCHEME}://open?url=${encodeURIComponent(page)}`;
}

/**
 * Offer the page to the app; resolves once the view is to be drawn here. While the app holds it, it never resolves
 * unless the person asks for the view here.
 */
export function handOff(link: string, wait = APP_WAIT_MS): Promise<void> {
  return new Promise((drawHere) => {
    const card = document.createElement("div");
    card.setAttribute("role", "status");
    card.style.cssText = [
      "position:fixed", "inset:0", "display:grid", "place-items:center", "z-index:100",
      "font:13px/1.5 -apple-system,BlinkMacSystemFont,'Inter',system-ui,sans-serif", "letter-spacing:-0.01em",
      "color:CanvasText", "background:Canvas", "color-scheme:light dark", "user-select:none", "-webkit-user-select:none",
    ].join(";");
    const words = document.createElement("p");
    words.style.cssText = "margin:0 0 12px;color:color-mix(in srgb,CanvasText 70%,transparent)";
    words.textContent = "Opening in the cavitas app…";
    const here = document.createElement("button");
    here.type = "button";
    here.textContent = "Show here instead";
    here.style.cssText = [
      "font:inherit", "color:CanvasText", "background:transparent", "border:1px solid color-mix(in srgb,CanvasText 18%,transparent)",
      "border-radius:9999px", "padding:5px 14px", "cursor:default",
    ].join(";");
    const middle = document.createElement("div");
    middle.style.cssText = "text-align:center";
    middle.append(words, here);
    card.append(middle);
    document.body.append(card);

    let timer = 0;
    const done = () => {
      clearTimeout(timer);
      window.removeEventListener("load", offer);
      window.removeEventListener("blur", taken);
      document.removeEventListener("visibilitychange", hidden);
      card.remove();
      drawHere();
    };
    // The app coming forward takes the focus from the browser: the page has been handed over.
    const taken = () => {
      clearTimeout(timer);
      words.textContent = "Opened in the cavitas app.";
    };
    const hidden = () => { if (document.visibilityState === "hidden") taken(); };
    window.addEventListener("blur", taken, { once: true });
    document.addEventListener("visibilitychange", hidden);
    here.addEventListener("click", () => {
      // Asked to stay: the address says so, so a reload stays too.
      const url = new URL(location.href);
      url.searchParams.set(BROWSER_MARK, "1");
      history.replaceState(history.state, "", url);
      done();
    });
    // Going to another program's address ends a load still under way: neither load event fires, and the page's first requests are dropped.
    const offer = () => {
      timer = window.setTimeout(done, wait);
      location.href = link;
    };
    if (document.readyState === "complete") offer();
    else window.addEventListener("load", offer, { once: true });
  });
}
