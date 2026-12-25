import { doc, setDoc, getDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { Ingredient, Recipe } from '../types';
import { instagramShortcode } from './instagramCover';
import { isCountUnit } from './quantity';

const PLATFORM_DOMAINS = ['tiktok.com', 'instagram.com', 'youtube.com', 'youtu.be'];

/** TikTok, Instagram or YouTube. Any other web link is a recipe website. */
export function isPlatformUrl(url: string): boolean {
  try {
    const host = new URL(url.trim()).hostname.toLowerCase().replace(/^www\./, '');
    return PLATFORM_DOMAINS.some(d => host === d || host.endsWith('.' + d));
  } catch {
    return false;
  }
}

/** Any http(s) link with a real host name; the backend checks the rest. */
export function isWebUrl(url: string): boolean {
  try {
    const parsed = new URL(url.trim());
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') && parsed.hostname.includes('.');
  } catch {
    return false;
  }
}

/** Pulls the platform video id out of a TikTok (numeric) or YouTube
 *  (11-char; watch?v=, youtu.be, /shorts/, /embed/) URL. Must stay in sync
 *  with the backend's `video_id_from_url` so doc ids match. */
export function videoIdFromUrl(url?: string | null): string | null {
  if (!url || !isPlatformUrl(url)) return null;
  const tiktok = url.match(/\/video\/(\d+)/);
  if (tiktok) return tiktok[1];
  const youtube = url.match(/(?:[?&]v=|youtu\.be\/|\/shorts\/|\/embed\/)([A-Za-z0-9_-]{11})/);
  return youtube ? youtube[1] : null;
}

// --- Failed-import memory ---------------------------------------------------
// Videos that went through extraction but yielded no ingredients are almost
// always not recipes at all. Remembering them means the next import run skips
// them instead of paying for the same failed extraction again.

const FAILED_IDS_KEY = 'chefSocial_failed_video_ids';

export function loadFailedImportIds(): Set<string> {
  try {
    const raw = localStorage.getItem(FAILED_IDS_KEY);
    return raw ? new Set<string>(JSON.parse(raw)) : new Set();
  } catch {
    return new Set();
  }
}

export function recordFailedImportId(key: string): void {
  try {
    const next = [...new Set([...loadFailedImportIds(), key])];
    localStorage.setItem(FAILED_IDS_KEY, JSON.stringify(next.slice(-2000)));
  } catch { /* quota - non-fatal */ }
}

export function clearFailedImportIds(): void {
  try { localStorage.removeItem(FAILED_IDS_KEY); } catch { /* ignore */ }
}

async function sha1Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-1', bytes);
  return Array.from(new Uint8Array(digest))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Deterministic Firestore document ID, byte-for-byte identical to the backend's
 * `stable_recipe_id`. Because the ID is derived from the content, re-importing
 * a video overwrites its recipe instead of creating a duplicate - which also
 * removes the need for a composite index on (user_id, source_url).
 */
export async function recipeDocId(uid: string, recipe: Partial<Recipe>): Promise<string> {
  const vid = recipe.video_id || videoIdFromUrl(recipe.source_url);
  const key = vid || (await sha1Hex(recipe.source_url || recipe.title || '')).slice(0, 20);
  return `${uid}_${key}`.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 200);
}

/** Stable identity for a recipe in local state, preferring content keys over the
 *  title (two recipes can share a title; that used to make them clobber each other). */
export function recipeKey(recipe: Partial<Recipe>): string {
  return recipe.id || recipe.video_id || recipe.source_url || recipe.title || '';
}

/** A web link without tracking parameters, fragment, "www." or trailing slash. */
function comparableUrl(url: string): string | null {
  try {
    const u = new URL(url.trim());
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    const path = u.pathname.replace(/\/+$/, '');
    return `${host}${path}`;
  } catch {
    return null;
  }
}

/** The saved recipe this link points to, if it is already in the cookbook. */
export function findSavedRecipe(link: string, saved: Recipe[]): Recipe | null {
  const vid = videoIdFromUrl(link);
  if (vid) {
    return saved.find(r => (r.video_id || videoIdFromUrl(r.source_url)) === vid) ?? null;
  }
  // Short links (vm.tiktok.com/...) carry no id; only the backend can resolve them.
  if (isPlatformUrl(link)) return null;
  const target = comparableUrl(link);
  if (!target) return null;
  return saved.find(r => r.source_url && comparableUrl(r.source_url) === target) ?? null;
}

export function isSameRecipe(a: Partial<Recipe>, b: Partial<Recipe>): boolean {
  const av = a.video_id || videoIdFromUrl(a.source_url);
  const bv = b.video_id || videoIdFromUrl(b.source_url);
  if (a.id && b.id) return a.id === b.id;
  if (av && bv) return av === bv;
  if (a.source_url && b.source_url) return a.source_url === b.source_url;
  return !!a.title && a.title === b.title;
}

/**
 * How a freshly fetched recipe goes into the cookbook. The same link gives the
 * copy already there, with its edits. A different recipe that only shares its
 * title gets a number: a recipe without a link is stored under its title, so it
 * would otherwise replace the other one.
 */
export function forCookbook(found: Recipe, saved: Recipe[]): { recipe: Recipe; isNew: boolean } {
  const existing = found.source_url ? findSavedRecipe(found.source_url, saved) : null;
  if (existing) return { recipe: existing, isNew: false };
  let recipe = found;
  for (let n = 2; saved.some(r => isSameRecipe(r, recipe)); n++) {
    if (saved.some(r => isSameRecipe(r, recipe) && r.title !== recipe.title)) {
      return { recipe: saved.find(r => isSameRecipe(r, recipe))!, isNew: false };
    }
    recipe = { ...found, title: `${found.title} (${n})` };
  }
  return { recipe, isNew: true };
}

/**
 * Thumbnail source for a recipe.
 *
 * Stored `image_url` values point at signed TikTok CDN URLs that expire (old
 * ones now return 403), so prefer the backend resolver whenever we know the
 * video id. Falls back to the stored URL for recipes saved before `video_id`
 * was recorded.
 */
export function thumbnailSrc(recipe: Partial<Recipe>): string | undefined {
  const vid = recipe.video_id || videoIdFromUrl(recipe.source_url);
  if (vid) return `/api/thumbnail?video_id=${encodeURIComponent(vid)}`;
  const stored = recipe.image_url || recipe.image || undefined;
  // Instagram's own links expire; a copy in our storage does not.
  const post = instagramShortcode(recipe.source_url);
  if (post && !stored?.startsWith('https://firebasestorage.googleapis.com/')) {
    return `/api/thumbnail?instagram=${encodeURIComponent(post)}`;
  }
  return stored;
}

/** "400 g" from amount + unit, without doubling a unit the amount already
 *  carries: the extractor often returns amount "400g" with unit "g". */

/** The ingredients with count-only units removed, or null when none had one. */
function cleanIngredients(list: Ingredient[] | undefined): Ingredient[] | null {
  if (!list?.some(ing => isCountUnit(ing.unit))) return null;
  return list.map(ing => (isCountUnit(ing.unit) ? { ...ing, unit: '' } : ing));
}

/**
 * The recipe with count-only units removed from its ingredients and from any
 * cached translation, or null when there was nothing to clean. Used to tidy
 * recipes saved before the extractor stopped writing "piece".
 */
export function withoutCountUnits(r: Recipe): Recipe | null {
  let changed = false;
  const next: Recipe = { ...r };
  const own = cleanIngredients(r.ingredients);
  if (own) { next.ingredients = own; changed = true; }
  if (r.translations) {
    const translations = { ...r.translations };
    for (const lang of Object.keys(translations) as Array<keyof typeof translations>) {
      const text = translations[lang];
      const cleaned = text && cleanIngredients(text.ingredients);
      if (text && cleaned) { translations[lang] = { ...text, ingredients: cleaned }; changed = true; }
    }
    next.translations = translations;
  }
  return changed ? next : null;
}

export { isCountUnit };

/** Kept for code that wants the stored text without language formatting. */
export function ingredientQuantity(ing: Pick<Ingredient, 'amount' | 'unit'>): string {
  const amount = (ing.amount || '').trim();
  let unit = (ing.unit || '').trim();
  if (isCountUnit(unit)) unit = '';
  if (unit && amount.toLowerCase().endsWith(unit.toLowerCase())) unit = '';
  return [amount, unit].filter(Boolean).join(' ');
}

export function toFirestoreDoc(uid: string, recipe: Recipe) {
  return {
    user_id: uid,
    title: recipe.title || '',
    description: recipe.description || '',
    ingredients: recipe.ingredients || [],
    instructions: recipe.instructions || [],
    tags: recipe.tags || [],
    image_url: recipe.image_url || null,
    prep_time: recipe.prep_time || null,
    cook_time: recipe.cook_time || null,
    servings: recipe.servings || null,
    source_url: recipe.source_url || null,
    video_id: recipe.video_id || videoIdFromUrl(recipe.source_url) || null,
    // Kept on re-save, so re-syncing a recipe does not move it to the top.
    created_at: recipe.created_at || Date.now(),
    language: recipe.language || null,
    translations: recipe.translations || null,
    nutrition: recipe.nutrition || null,
  };
}

/** Without a connection Firestore's setDoc never settles: it neither saves nor
 *  fails. Failing here lets the caller queue the recipe or say so. */
function requireConnection(): void {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new Error('offline');
}

/** Upserts a recipe under its deterministic ID. Returns the recipe with `id` set. */
export async function saveRecipeToCloud(uid: string, recipe: Recipe): Promise<Recipe> {
  requireConnection();
  const id = await recipeDocId(uid, recipe);
  const data = toFirestoreDoc(uid, recipe);
  await setDoc(doc(db, 'recipes', id), data);
  return { ...recipe, id, created_at: data.created_at };
}

/**
 * Saves an edited recipe over its existing document. saveRecipeToCloud would
 * derive the id again - from the title, for a recipe without a video id or
 * link - so renaming such a recipe would have created a copy.
 */
export async function updateRecipeInCloud(uid: string, recipe: Recipe): Promise<Recipe> {
  if (!recipe.id) return saveRecipeToCloud(uid, recipe);
  requireConnection();
  const data = toFirestoreDoc(uid, recipe);
  await setDoc(doc(db, 'recipes', recipe.id), data);
  return { ...recipe, created_at: data.created_at };
}

export async function recipeExistsInCloud(uid: string, recipe: Partial<Recipe>): Promise<boolean> {
  const id = await recipeDocId(uid, recipe);
  return (await getDoc(doc(db, 'recipes', id))).exists();
}

/**
 * Saves a recipe someone shared. One that is already in this cookbook stays as
 * it is, with its own edits. Without a link the title is the identity, so a
 * different recipe with the same title is saved under a numbered one.
 */
export async function keepSharedRecipe(uid: string, shared: Recipe): Promise<void> {
  requireConnection();
  const linked = !!(shared.source_url || shared.video_id);
  for (let n = 1; ; n++) {
    const recipe: Recipe = { ...shared, id: undefined, created_at: undefined, title: n === 1 ? shared.title : `${shared.title} (${n})` };
    const existing = await getDoc(doc(db, 'recipes', await recipeDocId(uid, recipe)));
    if (!existing.exists()) { await saveRecipeToCloud(uid, recipe); return; }
    const items = (list: Ingredient[] = []) => list.map(i => i.item).join('|');
    if (linked || items(existing.data().ingredients) === items(shared.ingredients)) return;
  }
}
