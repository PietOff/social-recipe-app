import { describe, expect, it } from 'vitest';
import { Recipe } from '../../types';
import {
  addDays, addMeal, containsAvoided, EMPTY_PLAN, fillWeek, isDinner, mealRecipe, openDays, planEntries, swapMeal, toggleOff, weekDays, weekStart,
} from '../plan';
import { recipe } from './helpers';

const dish = (title: string, extra: Partial<Recipe> = {}) =>
  recipe(title, ['ui', 'rijst', 'tomaat'], { id: title, servings: '4', tags: ['Dinner'], ...extra });
const MON = '2026-12-21';
const FRI = '2026-12-25';

describe('days', () => {
  it('starts the week on Monday, across the year and the clock change', () => {
    expect(weekStart(FRI)).toBe(MON);
    expect(weekStart('2026-12-27')).toBe(MON);
    expect(weekDays('2026-12-28')[6]).toBe('2027-01-03');
    expect(addDays('2027-03-27', 2)).toBe('2027-03-29');
  });
});

describe('fillWeek', () => {
  const recipes = Array.from({ length: 9 }, (_, i) => dish(`Gerecht ${i}`));

  it('fills only the open days that are left, without repeats', () => {
    let plan = toggleOff(EMPTY_PLAN, '2026-12-26');
    plan = addMeal(plan, FRI, recipes[0]);
    expect(openDays(plan, MON, FRI)).toEqual(['2026-12-27']);
    const full = fillWeek(EMPTY_PLAN, recipes, '2026-12-28', FRI);
    expect(full.meals).toHaveLength(7);
    expect(new Set(full.meals.map(m => m.key)).size).toBe(7);
  });

  it('repeats a dish only when the cookbook runs out, and leaves days empty without candidates', () => {
    expect(fillWeek(EMPTY_PLAN, recipes.slice(0, 2), '2026-12-28', FRI).meals).toHaveLength(7);
    expect(fillWeek(EMPTY_PLAN, [dish('Taart', { tags: ['Dessert'] })], '2026-12-28', FRI).meals).toHaveLength(0);
  });

  it('swaps for another dish on the same day', () => {
    const plan = addMeal(EMPTY_PLAN, FRI, recipes[0]);
    const swapped = swapMeal(plan, plan.meals[0].id, recipes);
    expect(swapped.meals[0].key).not.toBe('Gerecht 0');
    expect(swapped.meals[0].date).toBe(FRI);
    expect(swapMeal(plan, plan.meals[0].id, [recipes[0]])).toBe(plan);
  });
});

describe('what may be planned', () => {
  it('skips desserts and sides but keeps untagged dishes', () => {
    expect(isDinner(dish('Cake', { tags: ['Dessert'] }))).toBe(false);
    expect(isDinner(dish('Curry', { tags: ['Spicy'] }))).toBe(true);
    expect(isDinner(dish('Soep', { tags: ['Appetizer', 'Dinner'] }))).toBe(true);
  });

  it('leaves out ingredients in either language, and whole kinds', () => {
    const salmon = recipe('Pasta', ['salmon fillet', 'pasta', 'cream']);
    expect(containsAvoided(salmon, 'zalm')).toBe(true);
    expect(containsAvoided(salmon, 'champignons, vis')).toBe(true);
    expect(containsAvoided(salmon, 'noten')).toBe(false);
    expect(containsAvoided(recipe('Saté', ['pindakaas']), 'noten')).toBe(true);
    expect(containsAvoided(salmon, '')).toBe(false);
  });
});

describe('planEntries', () => {
  it('counts days from today, scales to the people and adds up a repeated dish', () => {
    const curry = dish('Curry');
    let plan = addMeal(EMPTY_PLAN, MON, curry); // past
    plan = addMeal(plan, FRI, curry); // 2 of 4
    plan = addMeal(plan, '2026-12-27', curry, 6);
    plan = addMeal(plan, '2026-12-28', curry); // next week
    const entries = planEntries(plan, [curry], MON, FRI);
    expect(entries).toHaveLength(1);
    expect(entries[0].factor).toBe(2);
    expect(entries[0].plan).toBe(MON);
  });

  it('finds a recipe again after it got its cloud id', () => {
    const plan = addMeal(EMPTY_PLAN, FRI, dish('Curry', { id: undefined, video_id: '7300000000000000001' }));
    const synced = dish('Curry met kip', { id: 'uid_7300000000000000001', video_id: '7300000000000000001' });
    expect(mealRecipe(plan.meals[0], [synced])).toBe(synced);
  });
});
