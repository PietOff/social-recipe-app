import { doc, getDoc, setDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { Recipe } from '../types';

/**
 * Share links for any number of recipes.
 *
 * One Firestore document holds at most 1 MB, and the rules allow 100 recipes in
 * one. A larger share is spread over several documents; the one in the link
 * lists the others in `parts`.
 */
const MAX_RECIPES = 100;
const MAX_CHARS = 300_000; // At most 900 kB, even if every character takes 3 bytes.
const THIRTY_DAYS = 30 * 24 * 60 * 60 * 1000;

export function splitForSharing(recipes: Recipe[]): Recipe[][] {
  const parts: Recipe[][] = [];
  let size = Infinity;
  for (const recipe of recipes) {
    const chars = JSON.stringify(recipe).length;
    if (size + chars > MAX_CHARS || parts[parts.length - 1].length >= MAX_RECIPES) {
      parts.push([]);
      size = 0;
    }
    parts[parts.length - 1].push(recipe);
    size += chars;
  }
  return parts;
}

/** Resolves to the token of the link. */
export async function createShare(uid: string, recipes: Recipe[]): Promise<string> {
  // The JSON round-trip strips `undefined`, which Firestore refuses.
  const chunks = splitForSharing(JSON.parse(JSON.stringify(recipes)));
  const tokens = chunks.map(() => crypto.randomUUID().replace(/-/g, ''));
  const now = Date.now();
  const write = (i: number, extra: object = {}) =>
    setDoc(doc(db, 'shared_links', tokens[i]), {
      recipes: chunks[i],
      created_by: uid,
      created_at: now,
      expires_at: now + THIRTY_DAYS,
      ...extra,
    });
  // The document in the link goes last, so a link that exists is complete.
  for (let i = 1; i < chunks.length; i++) await write(i);
  await write(0, chunks.length > 1 ? { parts: tokens.slice(1) } : {});
  return tokens[0];
}

export async function loadShare(token: string): Promise<Recipe[]> {
  const read = async (id: string) => {
    const snap = await getDoc(doc(db, 'shared_links', id));
    if (!snap.exists()) throw new Error('not-found');
    return snap.data();
  };
  const first = await read(token);
  const rest = await Promise.all((Array.isArray(first.parts) ? first.parts : []).map(read));
  return [first, ...rest].flatMap(part => part.recipes ?? []);
}
