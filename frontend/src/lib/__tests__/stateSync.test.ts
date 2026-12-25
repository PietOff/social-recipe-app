import { describe, expect, it } from 'vitest';
import { createStateSync, EMPTY_STATE, mergeItems, SharedState } from '../stateSync';
import { addMeal, removeMeal, updateMeal } from '../plan';
import { addExtra, toggleChecked } from '../shopping';
import { recipe } from './helpers';

/** A cloud with transactions, and devices that can be used while offline. */
function world() {
  let cloud: string | null = null;
  const device = (initial: SharedState = EMPTY_STATE) => {
    let mine = initial;
    let base: SharedState | null = null;
    let during: (() => void) | null = null;
    const engine = createStateSync({
      getMine: () => mine,
      setMine: s => { mine = s; },
      loadBase: () => base,
      saveBase: s => { base = s; },
      transact: async update => {
        await Promise.resolve();
        const next = update(cloud ? JSON.parse(cloud) : null);
        cloud = JSON.stringify(next);
        during?.();
        during = null;
        return next;
      },
    });
    return {
      sync: () => engine.sync(),
      dirty: () => engine.isDirty(),
      get: () => mine,
      plan: (f: (p: SharedState['plan']) => SharedState['plan']) => { mine = { ...mine, plan: f(mine.plan) }; },
      shop: (f: (s: SharedState['shopping']) => SharedState['shopping']) => { mine = { ...mine, shopping: f(mine.shopping) }; },
      whileSyncing: (f: () => void) => { during = f; },
    };
  };
  return { device };
}

const curry = recipe('Curry', ['kip'], { id: 'curry' });
const soup = recipe('Soep', ['ui'], { id: 'soup' });

describe('mergeItems', () => {
  it('applies my additions, removals and changes to their list', () => {
    const item = (k: string, v = 1) => ({ k, v });
    expect(mergeItems(
      [item('a'), item('b'), item('c')],
      [item('a', 2), item('c'), item('mine')],
      [item('a'), item('b'), item('theirs')],
      i => i.k,
    )).toEqual([item('a', 2), item('theirs'), item('mine')]);
  });
});

describe('two devices', () => {
  it('joins what each already had the first time', async () => {
    const { device } = world();
    const [a, b] = [device(), device()];
    a.plan(p => addMeal(p, '2026-12-28', curry));
    b.shop(s => addExtra(s, 'koffie'));
    await a.sync(); await b.sync(); await a.sync();
    expect(a.get()).toEqual(b.get());
    expect(a.get().plan.meals).toHaveLength(1);
    expect(a.get().shopping.extras).toEqual(['koffie']);
    expect(a.dirty()).toBe(false);
  });

  it('keeps both sides after offline changes, and removed stays removed', async () => {
    const { device } = world();
    const [a, b] = [device(), device()];
    a.plan(p => addMeal(p, '2026-12-28', curry));
    a.shop(s => addExtra(addExtra(s, 'melk'), 'koffie'));
    await a.sync(); await b.sync();
    const id = a.get().plan.meals[0].id;
    b.shop(s => toggleChecked(s, 'melk')); // in the shop
    a.plan(p => addMeal(removeMeal(p, id), '2026-12-29', soup)); // at home
    expect(b.dirty()).toBe(true);
    await a.sync(); await b.sync(); await a.sync();
    expect(a.get()).toEqual(b.get());
    expect(a.get().plan.meals.map(m => m.title)).toEqual(['Soep']);
    expect(a.get().shopping.checked).toEqual(['melk']);
    b.shop(s => toggleChecked(s, 'melk'));
    await b.sync(); await a.sync();
    expect(a.get().shopping.checked).toEqual([]);
  });

  it('keeps a change made during a round trip', async () => {
    const { device } = world();
    const [a, b] = [device(), device()];
    a.plan(p => addMeal(p, '2026-12-28', curry));
    a.whileSyncing(() => a.plan(p => updateMeal(p, p.meals[0].id, { people: 5 })));
    await a.sync(); await b.sync();
    expect(a.get().plan.meals[0].people).toBe(5);
    expect(b.get().plan.meals[0].people).toBe(5);
  });
});
