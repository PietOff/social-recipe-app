import { Recipe } from '../types';

/**
 * This device's copy of the cookbook, kept in IndexedDB.
 *
 * It used to live in localStorage, which Safari caps at about 5 MB for the whole
 * site. A cookbook of several hundred recipes with translations no longer fits:
 * the write threw after the recipes had been read from the cloud perfectly well,
 * and that was reported as "Could not reach the database".
 *
 * Nothing in here throws. For a signed-in user the cloud holds the real cookbook,
 * so a failed local copy must never make a cloud read, save or delete look failed.
 */
export const CLOUD_COPY = 'chefSocial_cached_cookbook';
export const LOCAL_ONLY = 'chefSocial_cookbook';
export type CookbookKey = typeof CLOUD_COPY | typeof LOCAL_ONLY;

const STORE = 'cookbooks';

function withStore<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('chefSocial', 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const fail = (e: unknown) => { db.close(); reject(e); };
      try {
        const tx = db.transaction(STORE, mode);
        const request = work(tx.objectStore(STORE));
        tx.oncomplete = () => { db.close(); resolve(request.result); };
        tx.onabort = () => fail(tx.error);
      } catch (e) {
        fail(e);
      }
    };
  });
}

function oldCopy(key: CookbookKey): Recipe[] | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) || 'null');
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function dropOldCopy(key: CookbookKey): void {
  try { localStorage.removeItem(key); } catch { /* storage blocked */ }
}

// One at a time and in order, so an older list can never land on a newer one.
let queue: Promise<unknown> = Promise.resolve();
function inOrder<T>(work: () => Promise<T>): Promise<T> {
  const result = queue.then(work);
  queue = result.catch(() => {});
  return result;
}

/** False when this device could not keep the list at all. */
export function storeCookbook(key: CookbookKey, recipes: Recipe[]): Promise<boolean> {
  return inOrder(async () => {
    try {
      await withStore('readwrite', s => s.put(recipes, key));
      dropOldCopy(key); // Frees the space the old copy took.
      return true;
    } catch (e) {
      console.warn('IndexedDB is not available, using localStorage', e);
      try {
        localStorage.setItem(key, JSON.stringify(recipes));
        return true;
      } catch (full) {
        console.warn('The cookbook could not be kept on this device', full);
        return false;
      }
    }
  });
}

/** A copy in localStorage is from before IndexedDB, or written when that failed: it is the newest. */
export function readCookbook(key: CookbookKey): Promise<Recipe[] | null> {
  return inOrder(async () => {
    const old = oldCopy(key);
    if (old) return old;
    try {
      return (await withStore<Recipe[] | undefined>('readonly', s => s.get(key))) ?? null;
    } catch (e) {
      console.warn('The cookbook on this device could not be read', e);
      return null;
    }
  });
}

export function forgetCookbook(key: CookbookKey): Promise<void> {
  return inOrder(async () => {
    dropOldCopy(key);
    try { await withStore('readwrite', s => s.delete(key)); } catch { /* nothing kept there */ }
  });
}
