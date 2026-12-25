import { Ingredient } from '../types';
import { Lang } from './i18n';
import { localUnit } from './quantity';
import { formatAmount, scaleIngredients } from './scale';
import { normalize } from './text';

/** A recipe on the shopping list, snapshotted when it was added. */
export interface ShoppingEntry {
  key: string;
  title: string;
  /** Scale factor chosen when it was added (2 = double the recipe). */
  factor: number;
  ingredients: Ingredient[];
  /** Monday of the week menu it came from; absent when added by hand. */
  plan?: string;
}

export interface ShoppingList {
  entries: ShoppingEntry[];
  /** Things typed in by hand: "wc-papier". */
  extras?: string[];
  /** Item keys ticked off in the shop. */
  checked: string[];
}

export interface ShoppingItem {
  key: string;
  name: string;
  /** "600 g", "2 el", "naar smaak" - one per unit, summed where possible. */
  amounts: string[];
  recipes: string[];
  /** Typed in by hand, so it can be taken off on its own. */
  extra?: boolean;
}

export const EMPTY_LIST: ShoppingList = { entries: [], checked: [] };

const STORAGE_KEY = 'chefSocial_shopping';

export function loadShoppingList(): ShoppingList {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return EMPTY_LIST;
    const parsed = JSON.parse(raw);
    return {
      entries: Array.isArray(parsed?.entries) ? parsed.entries : [],
      checked: Array.isArray(parsed?.checked) ? parsed.checked : [],
      extras: Array.isArray(parsed?.extras) ? parsed.extras : [],
    };
  } catch {
    return EMPTY_LIST;
  }
}

export function saveShoppingList(list: ShoppingList): void {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(list)); } catch { /* storage blocked */ }
}

/** Adds (or replaces, when the same recipe is added again) an entry. */
export function addEntry(list: ShoppingList, entry: ShoppingEntry): ShoppingList {
  return { ...list, entries: [...list.entries.filter(e => e.key !== entry.key), entry] };
}

export function removeEntry(list: ShoppingList, key: string): ShoppingList {
  return { ...list, entries: list.entries.filter(e => e.key !== key) };
}

export function addExtra(list: ShoppingList, text: string): ShoppingList {
  const name = text.trim();
  if (!name) return list;
  const key = itemKey(name);
  return {
    ...list,
    extras: [...(list.extras ?? []).filter(e => itemKey(e) !== key), name],
    // Asked for again, so it is to be bought again.
    checked: list.checked.filter(k => k !== key),
  };
}

export function removeExtra(list: ShoppingList, key: string): ShoppingList {
  return { ...list, extras: (list.extras ?? []).filter(e => itemKey(e) !== key) };
}

/**
 * Replaces what the week menu put on the list; anything added by hand stays.
 * An item stays ticked off only if it was for this same week and the amount
 * did not change: with a second chicken dish there is chicken to buy again.
 */
export function setPlanEntries(list: ShoppingList, week: string, entries: ShoppingEntry[]): ShoppingList {
  const next: ShoppingList = { ...list, entries: [...list.entries.filter(e => !e.plan), ...entries] };
  const previous = list.entries.filter(e => e.plan);
  const newWeek = previous.length > 0 && previous.every(e => e.plan !== week);
  const planned = new Set(aggregate({ entries, checked: [] }).map(i => i.key));
  const before = new Map(aggregate(list).map(i => [i.key, i.amounts.join('+')]));
  const after = new Map(aggregate(next).map(i => [i.key, i.amounts.join('+')]));
  next.checked = list.checked.filter(key =>
    after.has(key) && before.get(key) === after.get(key) && !(newWeek && planned.has(key)));
  return next;
}

export function toggleChecked(list: ShoppingList, itemKey: string): ShoppingList {
  const checked = list.checked.includes(itemKey)
    ? list.checked.filter(k => k !== itemKey)
    : [...list.checked, itemKey];
  return { ...list, checked };
}

const GLYPHS: Record<string, number> = { '¼': 1 / 4, '½': 1 / 2, '¾': 3 / 4, '⅓': 1 / 3, '⅔': 2 / 3 };

/**
 * "600g" -> { value: 600, unit: "g" }; "1½ el" and "1 1/2 el" -> 1.5 el.
 * Null for ranges and words, which are listed as they are.
 */
function parseQuantity(text: string): { value: number; unit: string } | null {
  const trimmed = text.trim();
  let value: number;
  let unit: string;
  const slash = trimmed.match(/^(?:(\d+)\s+)?(\d+)\/(\d+)\s*(.*)$/);
  if (slash) {
    const [, whole, num, den, rest] = slash;
    if (!Number(den)) return null;
    value = (whole ? Number(whole) : 0) + Number(num) / Number(den);
    unit = rest;
  } else {
    const plain = trimmed.match(/^(\d+(?:[.,]\d+)?)?\s*([¼½¾⅓⅔])?\s*(.*)$/);
    if (!plain || (!plain[1] && !plain[2])) return null;
    value = (plain[1] ? Number(plain[1].replace(',', '.')) : 0) + (plain[2] ? GLYPHS[plain[2]] : 0);
    unit = plain[3];
  }
  if (/^[-–\/\d]/.test(unit)) return null; // a range or something we cannot read
  return { value, unit: unit.trim() };
}

function itemKey(item: string): string {
  return normalize(item).replace(/\s+/g, ' ').trim();
}

/**
 * The whole list as one set of items: the same ingredient from several
 * recipes appears once, with quantities of the same unit added up. Amounts
 * that are not a single number ("2-3", "naar smaak") are listed as they are.
 */
export function aggregate(list: ShoppingList, lang: Lang = 'en'): ShoppingItem[] {
  const items = new Map<string, {
    name: string;
    sums: Map<string, { unit: string; value: number }>;
    other: string[];
    recipes: Set<string>;
  }>();

  for (const entry of list.entries) {
    for (const ing of scaleIngredients(entry.ingredients, entry.factor, lang)) {
      const name = (ing.item || '').trim();
      if (!name) continue;
      const key = itemKey(name);
      let item = items.get(key);
      if (!item) {
        item = { name, sums: new Map(), other: [], recipes: new Set() };
        items.set(key, item);
      }
      item.recipes.add(entry.title);

      // Units in the reader's language and in the singular, so "1 tbsp" and
      // "2 eetlepels" add up; the plural is chosen again for the total.
      const amount = (ing.amount || '').trim();
      let unit = localUnit(ing.unit, '1', lang);
      // "200g" already carries its unit.
      if (unit && amount.toLowerCase().endsWith((ing.unit || '').trim().toLowerCase())) unit = '';
      const text = [amount, unit].filter(Boolean).join(' ');
      if (!text) continue;
      const quantity = parseQuantity(text);
      if (quantity) {
        const unitKey = normalize(quantity.unit);
        const sum = item.sums.get(unitKey);
        if (sum) sum.value += quantity.value;
        else item.sums.set(unitKey, { ...quantity });
      } else if (!item.other.includes(text)) {
        item.other.push(text);
      }
    }
  }

  const extras = new Set((list.extras ?? []).map(itemKey));
  for (const name of list.extras ?? []) {
    const key = itemKey(name);
    if (!items.has(key)) items.set(key, { name, sums: new Map(), other: [], recipes: new Set() });
  }

  return [...items.entries()].map(([key, item]) => ({
    key,
    ...(extras.has(key) ? { extra: true } : {}),
    name: item.name,
    amounts: [
      ...[...item.sums.values()].map(s =>
        [formatAmount(s.value, lang), localUnit(s.unit, String(s.value), lang)].filter(Boolean).join(' ')),
      ...item.other,
    ],
    recipes: [...item.recipes],
  }));
}

/** Plain text for sharing or pasting into a notes app. */
export function toText(items: ShoppingItem[], checked: string[]): string {
  return items
    .map(item => `${checked.includes(item.key) ? '☑' : '☐'} ${[item.amounts.join(' + '), item.name].filter(Boolean).join(' ')}`)
    .join('\n');
}
