import { Recipe } from '../types';
import { cuisineLabel, hasLabel, labelKey, recipeLabels, totalMinutes } from './labels';
import { hasCurrentNutrition } from './nutrition';
import { coreName, isStaple, parseHave } from './pantry';
import { recipeKey, videoIdFromUrl } from './recipes';
import { parseServings } from './scale';
import { expandTerm } from './search';
import { ShoppingEntry } from './shopping';
import { containsTerm, normalize } from './text';

/**
 * The week menu: which recipe is planned on which day, for how many people.
 *
 * Kept on this device and synced like the shopping list (lib/stateSync.ts). Everything here works on the
 * saved cookbook alone, so planning needs neither the backend nor a connection.
 */

export interface PlannedMeal {
  id: string;
  /** Local calendar day, "2026-12-25". */
  date: string;
  /** recipeKey of the recipe, with its title as a fallback. */
  key: string;
  title: string;
  people: number;
}

export type PlanFilter = 'quick' | 'vegetarian' | 'protein' | 'light';
export const PLAN_FILTERS: PlanFilter[] = ['quick', 'vegetarian', 'protein', 'light'];

export interface MealPlan {
  people: number;
  filters: PlanFilter[];
  /** Ingredients to leave out, as typed: "champignons, vis". */
  avoid: string;
  meals: PlannedMeal[];
  /** Days without cooking; filling the week leaves them empty. */
  off: string[];
}

export const EMPTY_PLAN: MealPlan = { people: 2, filters: [], avoid: '', meals: [], off: [] };

const STORAGE_KEY = 'chefSocial_plan';
/** Older meals are dropped; until then they keep a dish from coming back too soon. */
const KEEP_DAYS = 60;
const REPEAT_DAYS = 14;

// --- Dates: local calendar days as text, so no time zone or DST surprises ---

export function toDay(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function fromDay(day: string): Date {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(day: string, n: number): string {
  const d = fromDay(day);
  return toDay(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n));
}

/** The Monday of the week `day` is in. */
export function weekStart(day: string): string {
  return addDays(day, -((fromDay(day).getDay() + 6) % 7));
}

export function weekDays(monday: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}

// --- Storage ---

export function loadPlan(today = toDay(new Date())): MealPlan {
  try {
    const p = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (!p) return EMPTY_PLAN;
    const oldest = addDays(today, -KEEP_DAYS);
    return {
      people: Number(p.people) > 0 ? Number(p.people) : EMPTY_PLAN.people,
      filters: Array.isArray(p.filters) ? PLAN_FILTERS.filter(f => p.filters.includes(f)) : [],
      avoid: typeof p.avoid === 'string' ? p.avoid : '',
      meals: Array.isArray(p.meals) ? p.meals.filter((m: PlannedMeal) => m?.date >= oldest) : [],
      off: Array.isArray(p.off) ? p.off.filter((d: string) => d >= oldest) : [],
    };
  } catch {
    return EMPTY_PLAN;
  }
}

export function savePlan(plan: MealPlan): void {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(plan)); } catch { /* storage blocked */ }
}

// --- Editing ---

let counter = 0;
function newMeal(recipe: Recipe, date: string, people: number): PlannedMeal {
  counter += 1;
  return {
    id: `${Date.now().toString(36)}-${counter}`,
    date,
    key: recipeKey(recipe),
    title: recipe.title || '',
    people,
  };
}

export function addMeal(plan: MealPlan, date: string, recipe: Recipe, people = plan.people): MealPlan {
  return {
    ...plan,
    meals: [...plan.meals, newMeal(recipe, date, people)],
    off: plan.off.filter(d => d !== date),
  };
}

export function removeMeal(plan: MealPlan, id: string): MealPlan {
  return { ...plan, meals: plan.meals.filter(m => m.id !== id) };
}

export function updateMeal(plan: MealPlan, id: string, change: Partial<PlannedMeal>): MealPlan {
  return { ...plan, meals: plan.meals.map(m => (m.id === id ? { ...m, ...change } : m)) };
}

export function toggleOff(plan: MealPlan, date: string): MealPlan {
  return { ...plan, off: plan.off.includes(date) ? plan.off.filter(d => d !== date) : [...plan.off, date] };
}

/** The saved recipe for a meal. A recipe planned before it reached the cloud
 *  gets another key once it has, so its video id and title count too. */
export function mealRecipe(meal: PlannedMeal, recipes: Recipe[]): Recipe | undefined {
  return recipes.find(r => recipeKey(r) === meal.key)
    ?? recipes.find(r => (r.video_id || videoIdFromUrl(r.source_url)) === meal.key || r.source_url === meal.key)
    ?? recipes.find(r => !!meal.title && r.title === meal.title);
}

// --- Choosing recipes ---

const NOT_DINNER = ['breakfast', 'snack', 'dessert', 'appetizer', 'drink', 'smoothie', 'cocktail', 'sauce', 'side'];

/** A main dish: tagged as dinner, or at least not as something else. */
export function isDinner(recipe: Recipe): boolean {
  if ((recipe.ingredients || []).length < 3) return false;
  const tags = (recipe.tags?.length ? recipe.tags : [recipe.category || '']).map(labelKey);
  return tags.includes('dinner') || !tags.some(tag => NOT_DINNER.includes(tag));
}

/** Leaving out a whole kind means leaving out everything in it. */
const KINDS: Array<{ names: string[]; members: string[] }> = [
  { names: ['fish', 'vis', 'seafood', 'zeevruchten'], members: ['salmon', 'tuna', 'cod', 'shrimp', 'mussel', 'squid', 'anchovy', 'ansjovis', 'haring', 'makreel', 'mackerel', 'trout', 'forel', 'crab', 'krab', 'lobster', 'kreeft', 'tilapia', 'sardine', 'oyster', 'oester'] },
  { names: ['shellfish', 'schaaldieren', 'schelpdieren'], members: ['shrimp', 'mussel', 'squid', 'crab', 'krab', 'lobster', 'kreeft', 'oyster', 'oester', 'scallop'] },
  { names: ['nuts', 'noten', 'nut', 'noot'], members: ['peanut', 'almond', 'amandel', 'cashew', 'walnut', 'walnoot', 'walnoten', 'hazelnut', 'hazelnoot', 'hazelnoten', 'pistachio', 'pistache', 'pecan', 'macadamia', 'pesto'] },
  { names: ['dairy', 'zuivel', 'lactose'], members: ['milk', 'cheese', 'cream', 'butter', 'yogurt', 'parmesan', 'mozzarella', 'feta', 'cheddar', 'ricotta', 'mascarpone', 'kwark'] },
];

function avoidTerms(entry: string): string[] {
  const own = expandTerm(entry);
  const members = KINDS.filter(k => own.some(term => k.names.includes(term))).flatMap(k => k.members);
  return [...own, ...members.flatMap(expandTerm)];
}

/** Whether an ingredient or the title names one of the things to leave out.
 *  A help, not an allergy check: it only knows what the recipe spells out. */
export function containsAvoided(recipe: Recipe, avoid: string): boolean {
  const terms = parseHave(avoid).flatMap(avoidTerms);
  if (terms.length === 0) return false;
  const names = [recipe.title || '', ...(recipe.ingredients || []).map(i => i.item || '')]
    // Avoiding egg must not rule out eggplant.
    .map(name => normalize(name).replace(/eggplant/g, 'aubergine'));
  return names.some(name => terms.some(term => containsTerm(name, term)));
}

/** Adds something to leave out, unless it is already there. */
export function addAvoid(plan: MealPlan, text: string): MealPlan {
  const current = parseHave(plan.avoid);
  const known = new Set(current.map(normalize));
  const added = parseHave(text).filter(entry => !known.has(normalize(entry)));
  return added.length ? { ...plan, avoid: [...current, ...added].join(', ') } : plan;
}

export function removeAvoid(plan: MealPlan, entry: string): MealPlan {
  return { ...plan, avoid: parseHave(plan.avoid).filter(e => e !== entry).join(', ') };
}

/**
 * What you can say no to in a dish: its ingredients by the name they are known
 * by, so "ripe cherry tomatoes, halved" is "tomatoes" and avoids every tomato.
 * Salt, oil and the like are left out.
 */
export function avoidableIngredients(recipe: Recipe): string[] {
  const names = new Map<string, string>();
  for (const { item } of recipe.ingredients || []) {
    if (!item || isStaple(item)) continue;
    const name = coreName(item).replace(/^(?:fijn ?|grof ?)?gehakte /, '');
    if (!name) continue;
    const last = name.split(' ').pop() || name;
    const known = expandTerm(name).length > 1 ? name : expandTerm(last).length > 1 ? last : name;
    names.set(known, known);
  }
  return [...names.values()];
}

/**
 * Rethinks the days still to come after something was ruled out: every dish
 * that now contains it is replaced, or taken off when nothing else fits.
 */
export function replanAvoided(
  plan: MealPlan, recipes: Recipe[], today: string, random?: () => number,
): { plan: MealPlan; replaced: number; removed: number } {
  let next = plan;
  let replaced = 0;
  let removed = 0;
  for (const meal of plan.meals) {
    if (meal.date < today) continue;
    const recipe = mealRecipe(meal, recipes);
    if (!recipe || !containsAvoided(recipe, plan.avoid)) continue;
    const without = removeMeal(next, meal.id);
    const best = rankFor(meal.date, recipes, without, random)[0];
    if (best) {
      next = updateMeal(next, meal.id, { key: recipeKey(best), title: best.title || '' });
      replaced += 1;
    } else {
      next = without;
      removed += 1;
    }
  }
  return { plan: next, replaced, removed };
}

function passes(recipe: Recipe, filter: PlanFilter): boolean {
  switch (filter) {
    case 'quick': {
      const minutes = totalMinutes(recipe);
      return minutes !== null && minutes > 0 && minutes <= 30;
    }
    case 'vegetarian': return hasLabel(recipe, 'Vegetarian') || hasLabel(recipe, 'Vegan');
    case 'protein': return hasLabel(recipe, 'High protein');
    case 'light': return hasCurrentNutrition(recipe) && (recipe.nutrition?.kcal ?? Infinity) <= 600;
  }
}

/** Every recipe the week may be filled with. */
export function candidates(recipes: Recipe[], plan: MealPlan): Recipe[] {
  return recipes.filter(r =>
    isDinner(r) && plan.filters.every(f => passes(r, f)) && !containsAvoided(r, plan.avoid));
}

function mainProtein(recipe: Recipe): string | null {
  return recipeLabels(recipe).find(l => l.kind === 'protein')?.value ?? null;
}

/**
 * Candidates for `date`, best first. In random order, except that a dish from
 * the two weeks around that day goes last, and one with the same cuisine or
 * main protein as the days next to it is held back.
 */
export function rankFor(
  date: string, recipes: Recipe[], plan: MealPlan, random: () => number = Math.random,
): Recipe[] {
  const near = plan.meals.filter(m => m.date > addDays(date, -REPEAT_DAYS) && m.date < addDays(date, REPEAT_DAYS));
  const used = new Set(near.map(m => { const r = mealRecipe(m, recipes); return r ? recipeKey(r) : m.key; }));
  const neighbours = near
    .filter(m => m.date >= addDays(date, -2) && m.date <= addDays(date, 2))
    .map(m => mealRecipe(m, recipes))
    .filter((r): r is Recipe => !!r);
  const cuisines = new Set(neighbours.map(cuisineLabel).filter(Boolean));
  const proteins = new Set(neighbours.map(mainProtein).filter(Boolean));

  return candidates(recipes, plan)
    .map(recipe => {
      let score = random();
      if (used.has(recipeKey(recipe))) score -= 10;
      if (cuisines.has(cuisineLabel(recipe))) score -= 0.5;
      if (proteins.has(mainProtein(recipe))) score -= 0.5;
      return { recipe, score };
    })
    .sort((a, b) => b.score - a.score)
    .map(entry => entry.recipe);
}

/** Days of the week that can still be filled: not past, not off, nothing planned. */
export function openDays(plan: MealPlan, monday: string, today: string): string[] {
  return weekDays(monday).filter(d =>
    d >= today && !plan.off.includes(d) && !plan.meals.some(m => m.date === d));
}

export function fillWeek(
  plan: MealPlan, recipes: Recipe[], monday: string, today: string, random?: () => number,
): MealPlan {
  return openDays(plan, monday, today).reduce((next, day) => {
    const best = rankFor(day, recipes, next, random)[0];
    return best ? addMeal(next, day, best) : next;
  }, plan);
}

/** Another dish for the same day, never the one that is there now. */
export function swapMeal(plan: MealPlan, id: string, recipes: Recipe[], random?: () => number): MealPlan {
  const meal = plan.meals.find(m => m.id === id);
  if (!meal) return plan;
  const current = mealRecipe(meal, recipes);
  const next = rankFor(meal.date, recipes, plan, random).find(r => r !== current);
  return next ? updateMeal(plan, id, { key: recipeKey(next), title: next.title || '' }) : plan;
}

// --- Groceries ---

/** How much of the recipe to make; 1 when it does not say how many it serves. */
export function mealFactor(meal: PlannedMeal, recipe: Recipe): number {
  const base = parseServings(recipe.servings);
  return base ? meal.people / base : 1;
}

/**
 * Shopping entries for the rest of the week. Days that have passed are left
 * out, and a dish planned twice becomes one entry for the total.
 */
export function planEntries(
  plan: MealPlan, recipes: Recipe[], monday: string, today: string, shown: (r: Recipe) => Recipe = r => r,
): ShoppingEntry[] {
  const entries = new Map<string, ShoppingEntry>();
  for (const meal of plan.meals) {
    if (meal.date < monday || meal.date > addDays(monday, 6) || meal.date < today) continue;
    const recipe = mealRecipe(meal, recipes);
    if (!recipe) continue;
    const key = `plan:${recipeKey(recipe)}`;
    const factor = mealFactor(meal, recipe);
    const existing = entries.get(key);
    if (existing) existing.factor += factor;
    else {
      const text = shown(recipe);
      entries.set(key, { key, title: text.title, factor, ingredients: text.ingredients || [], plan: monday });
    }
  }
  return [...entries.values()];
}
