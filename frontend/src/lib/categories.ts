import { Recipe } from '../types';
import { cuisineLabel, labelFacets, LabelFacet, labelKey, labelValues } from './labels';

/**
 * The cookbook's categories: first the meal, then the cuisine, then anything
 * else as extra filters. Every recipe is in at least one meal, so choosing one
 * never makes a recipe unfindable.
 */

export const MEALS = ['Breakfast', 'Lunch', 'Dinner', 'Snack', 'Dessert', 'Appetizer', 'Side', 'Drink', 'Other'] as const;
export type Meal = (typeof MEALS)[number];
/** Recipes whose cuisine is not clear. */
export const OTHER_CUISINE = 'Other cuisine';

const MEAL_KEYS = new Map<string, Meal>(MEALS.filter(m => m !== 'Other').map(m => [labelKey(m), m]));
MEAL_KEYS.set('brunch', 'Breakfast');

/** What a dish usually is when nobody tagged the meal. First match wins. */
const USUALLY: Array<[Meal, string[]]> = [
  ['Drink', ['smoothie', 'cocktail']],
  ['Side', ['sauce']],
  ['Lunch', ['sandwich', 'wrap', 'salad', 'soup']],
  ['Dinner', ['pasta', 'pizza', 'burger', 'tacos', 'burrito', 'bowl', 'stew', 'curry', 'rice', 'meat', 'fish', 'bbq', 'slow cooker',
    'chicken', 'beef', 'pork', 'lamb', 'seafood']],
];

export function mealsOf(recipe: Recipe): Meal[] {
  const own = (recipe.tags?.length ? recipe.tags : [recipe.category || ''])
    .map(tag => MEAL_KEYS.get(labelKey(tag)))
    .filter((m): m is Meal => !!m);
  if (own.length > 0) return [...new Set(own)];
  const labels = new Set(labelValues(recipe).map(labelKey));
  const usual = USUALLY.find(([, dishes]) => dishes.some(d => labels.has(d)));
  return [usual ? usual[0] : 'Other'];
}

export interface Category<T extends string = string> {
  value: T;
  count: number;
}

export interface MealCategory extends Category<Meal> {
  recipes: Recipe[];
}

export function mealCategories(recipes: Recipe[]): MealCategory[] {
  const found = new Map<Meal, Recipe[]>();
  for (const recipe of recipes) {
    for (const meal of mealsOf(recipe)) found.set(meal, [...(found.get(meal) ?? []), recipe]);
  }
  return MEALS.filter(m => found.has(m)).map(value => {
    const list = found.get(value) ?? [];
    return { value, count: list.length, recipes: list };
  });
}

export function cuisineOf(recipe: Recipe): string {
  return cuisineLabel(recipe) ?? OTHER_CUISINE;
}

/** Most common first, with the unclear ones last. */
export function cuisineCategories(recipes: Recipe[]): Category[] {
  const counts = new Map<string, number>();
  for (const recipe of recipes) counts.set(cuisineOf(recipe), (counts.get(cuisineOf(recipe)) ?? 0) + 1);
  return [...counts]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => Number(a.value === OTHER_CUISINE) - Number(b.value === OTHER_CUISINE)
      || b.count - a.count || a.value.localeCompare(b.value));
}

/** The remaining labels, without those that already are a meal or cuisine. */
export function extraFilters(recipes: Recipe[]): LabelFacet[] {
  const cuisines = new Set(recipes.map(r => labelKey(cuisineOf(r))));
  return labelFacets(recipes).filter(f =>
    f.kind !== 'cuisine' && !MEAL_KEYS.has(labelKey(f.value)) && !cuisines.has(labelKey(f.value)));
}
