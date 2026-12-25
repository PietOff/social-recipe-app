import { useCallback, useEffect, useRef } from 'react';
import { Recipe } from '../types';
import { canGetPhoto, isPhotoGone, makePhoto } from '../lib/recipePhoto';
import { recipeKey, thumbnailSrc } from '../lib/recipes';

/** Per visit; the server also has a daily maximum. */
const MAX_PER_VISIT = 5;
const FAILED_KEY = 'chefSocial_photo_failed';

function failedKeys(): string[] {
  try {
    const stored = JSON.parse(localStorage.getItem(FAILED_KEY) || '[]');
    return Array.isArray(stored) ? stored : [];
  } catch {
    return [];
  }
}

/**
 * Makes photos for saved recipes that have none, one at a time. Returns a
 * function to report a photo that did not load. Each recipe is tried once: a
 * dish the AI refuses would otherwise be paid for on every visit.
 */
export function usePhotoBackfill(
  enabled: boolean, recipes: Recipe[], onPhoto: (key: string, photo: string) => void,
): (recipe: Recipe) => void {
  const queue = useRef<Recipe[]>([]);
  const seen = useRef(new Set<string>());
  const made = useRef(0);
  const running = useRef(false);
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const onPhotoRef = useRef(onPhoto);
  onPhotoRef.current = onPhoto;

  const run = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    try {
      while (enabledRef.current && queue.current.length > 0 && made.current < MAX_PER_VISIT) {
        const recipe = queue.current.shift()!;
        if (!(await isPhotoGone(recipe))) continue;
        made.current += 1;
        const key = recipeKey(recipe);
        try {
          onPhotoRef.current(key, await makePhoto(recipe));
        } catch (e) {
          console.warn('No photo made', recipe.title, e);
          const status = (e as { status?: number }).status;
          // 502: the AI made nothing of this dish. Anything else (daily limit,
          // server asleep) is not about this recipe: stop, try next visit.
          if (status !== 502) return;
          try { localStorage.setItem(FAILED_KEY, JSON.stringify([...failedKeys(), key].slice(-200))); } catch { /* quota */ }
        }
      }
    } finally {
      running.current = false;
    }
  }, []);

  const report = useCallback((recipe: Recipe) => {
    const key = recipeKey(recipe);
    if (seen.current.has(key) || !canGetPhoto(recipe) || failedKeys().includes(key)) return;
    seen.current.add(key);
    queue.current.push(recipe);
    void run();
  }, [run]);

  // Recipes without any photo link never fail to load, so they are found here.
  useEffect(() => {
    if (!enabled) return;
    recipes.filter(r => !thumbnailSrc(r)).forEach(report);
    void run();
  }, [enabled, recipes, report, run]);

  return report;
}
