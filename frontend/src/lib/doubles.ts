import { Recipe } from '../types';
import { coreName, isStaple } from './pantry';
import { normalize } from './text';

/**
 * Recipes that are most likely the same dish saved twice. The same link is
 * never saved twice, but makers post a recipe again under a new link, and then
 * only the content gives it away: nearly the same ingredients, and a title that
 * shares words. Both are needed, as pasta dishes share many ingredients and
 * "chicken" is in half of the titles.
 */

const FILLER = new Set(['the', 'a', 'an', 'and', 'with', 'of', 'in', 'my', 'for', 'to', 'de', 'het', 'een', 'en', 'met', 'van', 'uit',
  'recipe', 'recept', 'easy', 'best', 'quick', 'simple', 'homemade', 'ultimate', 'perfect', 'delicious', 'makkelijke', 'snelle', 'beste',
  'lekkere', 'minute', 'minutes', 'minuten']);

interface Print { title: Set<string>; items: Set<string> }

function words(text: string): string[] {
  return normalize(text).split(/[^\p{L}]+/u).filter(w => w.length > 1 && !FILLER.has(w))
    .map(w => (w.length > 4 ? w.replace(/(?<!s)s$/, '') : w)); // "breasts" is "breast"
}

function print(recipe: Recipe): Print {
  // The last word is the product: "baby button mushrooms" and "mushrooms".
  const items = (recipe.ingredients ?? []).filter(i => i.item && !isStaple(i.item))
    .map(i => words(coreName(i.item)).pop()).filter((w): w is string => !!w);
  return { title: new Set(words(recipe.title || '')), items: new Set(items) };
}

function overlap(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let both = 0;
  for (const x of a) if (b.has(x)) both++;
  return both / (a.size + b.size - both);
}

function alike(a: Print, b: Print): boolean {
  if (Math.min(a.items.size, b.items.size) < 3) return false; // too little to go on
  const title = overlap(a.title, b.title);
  const items = overlap(a.items, b.items);
  return (title >= 0.5 && items >= 0.7) || (title === 1 && items >= 0.6) || (title >= 0.3 && items >= 0.9);
}

/** The saved recipe that `recipe` looks like, if any. */
export function findDouble(recipe: Recipe, saved: Recipe[]): Recipe | null {
  const own = print(recipe);
  return saved.find(r => r !== recipe && alike(own, print(r))) ?? null;
}

/** Groups of likely doubles, the oldest first in each. */
export function findDoubles(recipes: Recipe[]): Recipe[][] {
  const prints = recipes.map(print);
  const group = recipes.map((_, i) => i);
  const root = (i: number): number => (group[i] === i ? i : (group[i] = root(group[i])));
  for (let i = 0; i < recipes.length; i++) {
    for (let j = i + 1; j < recipes.length; j++) if (alike(prints[i], prints[j])) group[root(j)] = root(i);
  }
  const found = new Map<number, Recipe[]>();
  recipes.forEach((r, i) => found.set(root(i), [...(found.get(root(i)) ?? []), r]));
  return [...found.values()].filter(g => g.length > 1)
    .map(g => g.sort((a, b) => (a.created_at ?? 0) - (b.created_at ?? 0)));
}
