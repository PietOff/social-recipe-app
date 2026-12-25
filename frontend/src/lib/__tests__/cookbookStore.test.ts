import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Recipe } from '../../types';
import { CLOUD_COPY, LOCAL_ONLY, forgetCookbook, readCookbook, storeCookbook } from '../cookbookStore';

const book = (...titles: string[]) => titles.map(title => ({ title, ingredients: [], instructions: [], tags: [] }) as unknown as Recipe);
const titles = (list: Recipe[] | null) => list?.map(r => r.title);
let kept: Map<string, string>;

/** localStorage that refuses anything over `limit` characters, like Safari. */
function storage(limit = 1000) {
  kept = new Map();
  return {
    getItem: (k: string) => kept.get(k) ?? null,
    removeItem: (k: string) => void kept.delete(k),
    setItem: (k: string, v: string) => {
      if (v.length > limit) throw new DOMException('full', 'QuotaExceededError');
      kept.set(k, v);
    },
  };
}

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('localStorage', storage());
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('cookbook on this device', () => {
  it('keeps a cookbook that does not fit in localStorage', async () => {
    const big = book('x'.repeat(5000));
    expect(await storeCookbook(CLOUD_COPY, big)).toBe(true);
    expect(await readCookbook(CLOUD_COPY)).toEqual(big);
  });

  it('reads the copy from before, and frees its space on the next write', async () => {
    kept.set(LOCAL_ONLY, JSON.stringify(book('old')));
    expect(titles(await readCookbook(LOCAL_ONLY))).toEqual(['old']);
    await storeCookbook(LOCAL_ONLY, book('new', 'old'));
    expect(kept.size).toBe(0);
    expect(titles(await readCookbook(LOCAL_ONLY))).toEqual(['new', 'old']);
  });

  it('ends with the last list when writes follow each other quickly', async () => {
    void storeCookbook(CLOUD_COPY, book('a'));
    void storeCookbook(CLOUD_COPY, book('a', 'b'));
    expect(titles(await readCookbook(CLOUD_COPY))).toEqual(['a', 'b']);
  });

  it('keeps the two cookbooks apart and forgets one', async () => {
    await storeCookbook(CLOUD_COPY, book('cloud'));
    await storeCookbook(LOCAL_ONLY, book('local'));
    await forgetCookbook(CLOUD_COPY);
    expect(await readCookbook(CLOUD_COPY)).toBeNull();
    expect(titles(await readCookbook(LOCAL_ONLY))).toEqual(['local']);
  });

  it('never throws: falls back to localStorage, then says it did not fit', async () => {
    vi.stubGlobal('indexedDB', { open: () => { throw new Error('blocked'); } });
    expect(await storeCookbook(CLOUD_COPY, book('small'))).toBe(true);
    expect(titles(await readCookbook(CLOUD_COPY))).toEqual(['small']);
    expect(await storeCookbook(CLOUD_COPY, book('x'.repeat(5000)))).toBe(false);
  });
});
