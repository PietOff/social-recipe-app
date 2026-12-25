import { describe, expect, it } from 'vitest';
import { canGetPhoto, isPhotoGone } from '../recipePhoto';
import { thumbnailSrc } from '../recipes';
import { recipe } from './helpers';

const video = recipe('Naan', ['bloem', 'yoghurt'], { id: 'u_1', video_id: '7300000000000000001' });
const status = (n: number) => (async () => ({ status: n })) as unknown as typeof fetch;

describe('photos for recipes without one', () => {
  it('only pays for a new photo when the video is really gone', async () => {
    expect(await isPhotoGone(video, status(404))).toBe(true);
    expect(await isPhotoGone(video, status(503))).toBe(false);
    expect(await isPhotoGone(video, status(200))).toBe(false);
    expect(await isPhotoGone(video, (async () => { throw new Error('offline'); }) as unknown as typeof fetch)).toBe(false);
    expect(await isPhotoGone(recipe('Soep', ['ui', 'prei']))).toBe(true);
  });

  it('needs ingredients, a saved recipe and no generated photo yet', () => {
    expect(canGetPhoto(video)).toBe(true);
    expect(canGetPhoto({ ...video, ingredients: [] })).toBe(false);
    expect(canGetPhoto({ ...video, id: undefined })).toBe(false);
    const done = { ...video, image_url: 'data:image/jpeg;base64,xx' };
    expect(canGetPhoto(done)).toBe(false);
    expect(thumbnailSrc(done)).toBe(done.image_url);
  });
});
