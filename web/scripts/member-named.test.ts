/** Which member an index names: the one rule the search, the swap and the fetch share. */

import { memberOf } from "../src/state/selection";
import { check } from "./harness";

check("a page with no set names no member", memberOf(null, 0) === null);
check("a set of documents names the member the index points at", memberOf({}, 3) === 3);
check(
  "a packed set names no member, because every one of them is already a frame",
  memberOf({ packed: true }, 3) === null,
);
check(
  "the answer does not depend on the index, only on how the set is stored",
  memberOf({ packed: true }, 0) === null && memberOf({}, 0) === 0,
);
