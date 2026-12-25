import { useCallback, useEffect, useRef } from 'react';
import { doc, onSnapshot, runTransaction } from 'firebase/firestore';
import { db } from '../firebase';
import { createStateSync, SharedState } from '../lib/stateSync';

const BASE_KEY = 'chefSocial_state_base';
const SAVE_DELAY_MS = 700;

function loadBase(uid: string): SharedState | null {
  try {
    const stored = JSON.parse(localStorage.getItem(BASE_KEY) || 'null');
    return stored?.uid === uid ? stored.state : null;
  } catch {
    return null;
  }
}

/**
 * Syncs the week menu and shopping list with `user_state/{uid}` while signed
 * in. Without a connection, or while the security rule for that collection is
 * not published, everything simply stays on this device and is sent later.
 *
 * Returns a function for logging out: it tells whether everything here is
 * safely in the cloud, and so may be cleared from this device.
 */
export function useStateSync(
  uid: string | null, ready: boolean, state: SharedState, apply: (state: SharedState) => void,
): () => boolean {
  const mine = useRef(state);
  mine.current = state;
  const applyRef = useRef(apply);
  applyRef.current = apply;
  const engine = useRef<ReturnType<typeof createStateSync> | null>(null);

  const run = useCallback(() => {
    if (!engine.current || navigator.onLine === false) return;
    engine.current.sync().catch(e => console.warn('Week menu and groceries not synced; kept on this device', e));
  }, []);

  useEffect(() => {
    if (!uid || !ready) return;
    const ref = doc(db, 'user_state', uid);
    let active = true;
    engine.current = createStateSync({
      getMine: () => mine.current,
      setMine: next => {
        if (!active) return;
        mine.current = next;
        applyRef.current(next);
      },
      loadBase: () => loadBase(uid),
      saveBase: next => {
        if (!active) return;
        try { localStorage.setItem(BASE_KEY, JSON.stringify({ uid, state: next })); } catch { /* quota */ }
      },
      transact: update => runTransaction(db, async tx => {
        const stored = (await tx.get(ref)).data()?.state;
        const next = update(typeof stored === 'string' ? JSON.parse(stored) : null);
        // As text: Firestore refuses undefined fields and reorders keys.
        const text = JSON.stringify(next);
        if (text !== stored) tx.set(ref, { state: text, updated_at: Date.now() });
        return next;
      }),
    });

    // Fires at once, and again for every change from another device.
    const stop = onSnapshot(ref, snapshot => {
      if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return;
      const base = loadBase(uid);
      if (!base || snapshot.data()?.state !== JSON.stringify(base)) run();
    }, e => console.warn('Week menu and groceries are not shared between devices', e));
    window.addEventListener('online', run);
    run();
    return () => {
      active = false;
      engine.current = null;
      stop();
      window.removeEventListener('online', run);
    };
  }, [uid, ready, run]);

  // Own changes, shortly after the last one.
  useEffect(() => {
    if (!uid || !ready) return;
    const timer = setTimeout(() => { if (engine.current?.isDirty()) run(); }, SAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [state.plan, state.shopping, uid, ready, run]);

  return useCallback(() => !!uid && !!loadBase(uid) && !!engine.current && !engine.current.isDirty(), [uid]);
}
