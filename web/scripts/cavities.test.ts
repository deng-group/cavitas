/** The cavity-search notice follows the cavity layer, not the request timer. */

import { cavitySearchNotice } from "../src/features/cavity/search";
import { check } from "./harness";

check(
  "a completed search says how many cavities were found",
  cavitySearchNotice(3, true) === "3 cavities",
);
check(
  "one cavity keeps the singular noun",
  cavitySearchNotice(1, true) === "1 cavity",
);
check(
  "an empty result is stated without elapsed time",
  cavitySearchNotice(0, true) === "No cavities",
);
check(
  "the cavity-search notice is absent while cavity display is off",
  cavitySearchNotice(3, false) === null,
);
