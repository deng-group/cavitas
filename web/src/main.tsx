import { readServed } from "./served";
import { setHtmlBoot } from "./state/html-boot";
import { appLink, handOff } from "./link/app-handoff";
import "./styles.css";
import "./settings-rows.css";
import "./buffering.css";
import "./widgets.css";
import "./touch.css";

readServed();
const values = Object.fromEntries(Object.getOwnPropertyNames(window)
  .filter((key) => key.startsWith("__CAVITAS_"))
  .map((key) => [key, (window as unknown as Record<string, unknown>)[key]]));
setHtmlBoot(values);
// A notebook's linked view offers itself to the cavitas app first; the view is drawn here once it is not taken.
const toApp = appLink(location, values.__CAVITAS_LINKED__ as { base?: string } | undefined);
void (toApp ? handOff(toApp) : Promise.resolve()).then(() => import("./html-main"));
