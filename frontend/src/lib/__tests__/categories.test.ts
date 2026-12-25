import { describe, expect, it } from 'vitest';
import { cuisineCategories, extraFilters, mealCategories, mealsOf, OTHER_CUISINE } from '../categories';
import { recipe } from './helpers';

const burrito = recipe('Burrito', ['kip', 'rijst'], { tags: ['Dinner', 'Lunch', 'Spicy'] });
const pasta = recipe('Pasta carbonara', ['spaghetti', 'spek'], { tags: ['Dinner'] });
const club = recipe('Kip Club Sandwich', ['kip', 'brood'], { tags: ['Chicken', 'Sandwich'] });
const mystery = recipe('Iets', ['ui'], { tags: ['Quick'] });

describe('meals', () => {
  it('uses the tags, then what the dish usually is, and always finds a place', () => {
    expect(mealsOf(burrito)).toEqual(['Dinner', 'Lunch']);
    expect(mealsOf(club)).toEqual(['Lunch']);
    expect(mealsOf(recipe('Brunch', ['ei'], { tags: ['Brunch'] }))).toEqual(['Breakfast']);
    expect(mealsOf(mystery)).toEqual(['Other']);
    expect(mealCategories([burrito, pasta, club, mystery]).map(m => [m.value, m.count]))
      .toEqual([['Lunch', 2], ['Dinner', 2], ['Other', 1]]);
  });
});

describe('cuisines and extra filters', () => {
  it('counts every recipe once and puts the unclear ones last', () => {
    const list = cuisineCategories([mystery, burrito, pasta, club]);
    expect(list.at(-1)).toEqual({ value: OTHER_CUISINE, count: 2 });
    expect(list.map(c => c.value)).toEqual(expect.arrayContaining(['Mexican', 'Italian']));
    expect(list.reduce((n, c) => n + c.count, 0)).toBe(4);
  });

  it('does not repeat meals and cuisines among the extras', () => {
    const values = extraFilters([burrito, pasta]).map(f => f.value);
    expect(values).toContain('Spicy');
    expect(values).not.toContain('Dinner');
    expect(values).not.toContain('Mexican');
  });
});
