'use client';

import { useSyncExternalStore } from 'react';

/**
 * Makes the installed app open without a connection (public/sw.js) and asks
 * the browser not to clear the cookbook, week menu and groceries kept here.
 * Not in development, where a cached page would hide every change.
 */
export function registerOffline(): void {
  if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('/sw.js').catch(e => console.warn('Offline support unavailable', e));
  navigator.storage?.persist?.().catch(() => { /* a request, not a requirement */ });
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener('online', onChange);
  window.addEventListener('offline', onChange);
  return () => {
    window.removeEventListener('online', onChange);
    window.removeEventListener('offline', onChange);
  };
}

export function useOnline(): boolean {
  return useSyncExternalStore(subscribe, () => navigator.onLine, () => true);
}
