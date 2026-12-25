import { EMPTY_PLAN, MealPlan } from './plan';
import { EMPTY_LIST, ShoppingList } from './shopping';

/**
 * Keeps the week menu and the shopping list the same on every device.
 *
 * Each device remembers the version it last agreed on with the cloud (the
 * base). Its own changes are what differs from that base, and only those are
 * applied to the cloud version. So ticking off milk in the shop without a
 * connection does not undo the dish someone planned at home meanwhile, and no
 * device's clock matters.
 */

export interface SharedState {
  plan: MealPlan;
  shopping: ShoppingList;
}

export const EMPTY_STATE: SharedState = { plan: EMPTY_PLAN, shopping: EMPTY_LIST };

/** Their list, with what I removed taken out and what I added or changed put in. */
export function mergeItems<T>(base: T[], mine: T[], theirs: T[], keyOf: (item: T) => string): T[] {
  const baseBy = new Map(base.map(i => [keyOf(i), JSON.stringify(i)]));
  const mineBy = new Map(mine.map(i => [keyOf(i), i]));
  const theirKeys = new Set(theirs.map(keyOf));
  const changed = (key: string, item: T) => baseBy.get(key) !== JSON.stringify(item);

  const kept = theirs
    .filter(i => mineBy.has(keyOf(i)) || !baseBy.has(keyOf(i)))
    .map(i => {
      const own = mineBy.get(keyOf(i));
      return own !== undefined && changed(keyOf(i), own) ? own : i;
    });
  // New here, or changed here while it was removed there: a change wins.
  const added = mine.filter(i => !theirKeys.has(keyOf(i)) && changed(keyOf(i), i));
  return [...kept, ...added];
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const pick = <T>(base: T, mine: T, theirs: T): T => (same(base, mine) ? theirs : mine);
const self = (s: string) => s;

export function mergeState(base: SharedState, mine: SharedState, theirs: SharedState): SharedState {
  const [bp, mp, tp] = [base.plan, mine.plan, theirs.plan];
  const [bs, ms, ts] = [base.shopping, mine.shopping, theirs.shopping];
  return {
    plan: {
      people: pick(bp.people, mp.people, tp.people),
      filters: pick(bp.filters, mp.filters, tp.filters),
      avoid: pick(bp.avoid, mp.avoid, tp.avoid),
      meals: mergeItems(bp.meals, mp.meals, tp.meals, m => m.id),
      off: mergeItems(bp.off, mp.off, tp.off, self),
    },
    shopping: {
      entries: mergeItems(bs.entries, ms.entries, ts.entries, e => e.key),
      checked: mergeItems(bs.checked, ms.checked, ts.checked, self),
      extras: mergeItems(bs.extras ?? [], ms.extras ?? [], ts.extras ?? [], self),
    },
  };
}

export interface SyncDeps {
  getMine: () => SharedState;
  /** Shows a state that came out of a merge. */
  setMine: (state: SharedState) => void;
  loadBase: () => SharedState | null;
  saveBase: (state: SharedState) => void;
  /**
   * Atomically replaces the cloud version with `update(current)`, where
   * current is null when nothing is stored yet, and returns the result.
   */
  transact: (update: (theirs: SharedState | null) => SharedState) => Promise<SharedState>;
}

export function createStateSync(deps: SyncDeps) {
  let running: Promise<void> | null = null;
  let again = false;

  async function once(): Promise<void> {
    const base = deps.loadBase() ?? EMPTY_STATE;
    const sent = deps.getMine();
    const agreed = await deps.transact(theirs => mergeState(base, sent, theirs ?? EMPTY_STATE));
    deps.saveBase(agreed);
    // Anything changed here during the round trip goes on top.
    const current = deps.getMine();
    const next = mergeState(sent, current, agreed);
    if (!same(next, current)) deps.setMine(next);
    if (!same(next, agreed)) again = true;
  }

  return {
    /** One round at a time; a request during a round starts another after it. */
    sync(): Promise<void> {
      if (running) {
        again = true;
        return running;
      }
      running = (async () => {
        try {
          do {
            again = false;
            await once();
          } while (again);
        } finally {
          running = null;
        }
      })();
      return running;
    },
    /** Whether this device has changes the cloud does not have yet. */
    isDirty(): boolean {
      const base = deps.loadBase() ?? EMPTY_STATE;
      const mine = deps.getMine();
      return !same(mergeState(base, mine, base), mergeState(base, base, base));
    },
  };
}
