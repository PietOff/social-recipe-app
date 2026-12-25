import { Recipe } from '../types';
import { apiPost } from './api';
import { hasGeneratedPhoto, thumbnailSrc } from './recipes';

/** Small enough to keep inside the recipe, sharp enough for its card. */
const WIDTH = 440;
const HEIGHT = 330;

/** Enough to go on: without ingredients the AI would be guessing the dish. */
export function canGetPhoto(recipe: Recipe): boolean {
  return !!recipe.id && !!recipe.title && !hasGeneratedPhoto(recipe)
    && (recipe.ingredients || []).filter(i => (i.item || '').trim()).length >= 2;
}

/**
 * Whether a photo that failed to load is gone for good. For a video the
 * thumbnail route tells: 404 when TikTok says it was removed, 503 when it is
 * only refusing for now. That difference matters, as a new photo costs money.
 * Other links (Instagram, recipe sites) expire or block, and stay that way.
 */
export async function isPhotoGone(recipe: Recipe, fetcher: typeof fetch = fetch): Promise<boolean> {
  const src = thumbnailSrc(recipe);
  if (!src) return true;
  if (!src.startsWith('/api/thumbnail')) return true;
  try {
    return (await fetcher(src, { cache: 'no-store' })).status === 404;
  } catch {
    return false;
  }
}

async function shrink(src: string): Promise<string> {
  const image = new Image();
  image.src = src;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const scale = Math.max(WIDTH / image.width, HEIGHT / image.height);
  const [w, h] = [image.width * scale, image.height * scale];
  canvas.getContext('2d')?.drawImage(image, (WIDTH - w) / 2, (HEIGHT - h) / 2, w, h);
  return canvas.toDataURL('image/jpeg', 0.7);
}

/** A photo of the dish as a data URL, made from its title and ingredients. */
export async function makePhoto(recipe: Recipe): Promise<string> {
  const { mime, data } = await apiPost<{ mime: string; data: string }>('/recipe-photo', {
    title: recipe.title,
    ingredients: (recipe.ingredients || [])
      .map(i => [i.amount, i.unit, i.item].map(x => (x || '').trim()).filter(Boolean).join(' '))
      .filter(Boolean),
  });
  return shrink(`data:${mime};base64,${data}`);
}
