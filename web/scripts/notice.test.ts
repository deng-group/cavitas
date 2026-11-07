/** A layer can dismiss its own notice without disturbing another action's. */

import { clearNotice, notify, useNotice } from "../src/ui/Notice";
import { check } from "./harness";

notify("3 cavities", "cavity-detection");
clearNotice("cavity-detection");
check("a matching topic dismisses its notice", useNotice.getState().notice === null);

notify("Copied", "clipboard");
clearNotice("cavity-detection");
check(
  "hiding cavities leaves an unrelated notice alone",
  useNotice.getState().notice?.message === "Copied",
);
