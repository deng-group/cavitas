import type { DrawnGroup, Entry } from "./drawn";

/** Only cross-group bond ends need an owner lookup, so not every drawn entry is retained. */
const owners = new WeakMap<readonly DrawnGroup[], WeakMap<Entry, DrawnGroup>>();
export function holdGroupOwners(groups: readonly DrawnGroup[], held: WeakMap<Entry, DrawnGroup>): void { owners.set(groups, held); }
export function groupOwner(groups: readonly DrawnGroup[], entry: Entry): DrawnGroup | undefined { return owners.get(groups)?.get(entry); }
