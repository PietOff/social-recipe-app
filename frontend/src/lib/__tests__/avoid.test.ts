import { describe, expect, it } from 'vitest';
import { addAvoid, addMeal, avoidableIngredients, containsAvoided, EMPTY_PLAN, removeAvoid, replanAvoided } from '../plan';
import { recipe } from './helpers';

const dish = (id: string, ...items: string[]) => recipe(id, [...items, 'rijst', 'sojasaus'], { id, tags: ['Dinner'] });
const TODAY = '2026-12-25';
const curry = dish('Curry', 'Champignons, in plakjes', 'ui');
const stew = dish('Stoof', 'rundvlees', 'mushrooms');
const pasta = dish('Pasta', 'courgette', 'kaas');

describe('ruling out an ingredient', () => {
  it('replaces every coming dish that has it, in either language, and leaves the rest', () => {
    let plan = addMeal(EMPTY_PLAN, '2026-12-24', curry); // already eaten
    plan = addMeal(plan, '2026-12-26', curry);
    plan = addMeal(plan, '2026-12-27', pasta);
    plan = addMeal(plan, '2026-12-28', stew);
    const { plan: next, replaced, removed } = replanAvoided(addAvoid(plan, 'champignons'), [curry, stew, pasta, dish('Soep', 'prei')], TODAY);
    expect([replaced, removed]).toEqual([2, 0]);
    expect(next.meals.map(m => m.title)).toEqual(['Curry', expect.not.stringMatching(/Curry|Stoof/), 'Pasta', expect.not.stringMatching(/Curry|Stoof/)]);
    expect(next.meals[1].date).toBe('2026-12-26');
  });

  it('empties the day when nothing else fits', () => {
    const result = replanAvoided(addAvoid(addMeal(EMPTY_PLAN, TODAY, curry), 'ui'), [curry], TODAY);
    expect(result).toMatchObject({ replaced: 0, removed: 1 });
    expect(result.plan.meals).toEqual([]);
  });

  it('keeps a tidy list', () => {
    const plan = addAvoid(addAvoid(EMPTY_PLAN, 'vis, ui'), 'Ui');
    expect(plan.avoid).toBe('vis, ui');
    expect(removeAvoid(plan, 'vis').avoid).toBe('ui');
  });

  it('offers ingredients by their plain name, without staples', () => {
    expect(avoidableIngredients(recipe('X', ['ripe cherry tomatoes, halved', 'fijngehakte ui', 'olijfolie', 'zout', 'harissa'])))
      .toEqual(['tomatoes', 'ui', 'harissa']);
  });

  it('does not mistake eggplant for egg', () => {
    expect(containsAvoided(recipe('X', ['eggplant']), 'ei')).toBe(false);
    expect(containsAvoided(recipe('X', ['eggplant']), 'aubergine')).toBe(true);
  });
});
