import React, { useEffect, useState } from 'react';
import { apiPost } from '../lib/api';
import { useLang } from '../lib/i18n';
import extras from './extras.module.css';
import styles from './share.module.css';

interface Item { id: string; from_name: string; from_email: string; token: string; count: number }

/** Recipes another user sent to this account. */
export default function ShareInbox({ uid }: { uid: string }) {
  const { t } = useLang();
  const [items, setItems] = useState<Item[]>([]);

  useEffect(() => {
    let active = true;
    setItems([]);
    const load = () => apiPost<{ items: Item[] }>('/share-inbox', {})
      .then(r => { if (active) setItems(r.items); })
      .catch(e => console.warn('Shared recipes could not be checked', e));
    void load();
    let last = Date.now();
    const again = () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < 5 * 60_000) return;
      last = Date.now();
      void load();
    };
    document.addEventListener('visibilitychange', again);
    return () => { active = false; document.removeEventListener('visibilitychange', again); };
  }, [uid]);

  const dismiss = (id: string) => {
    setItems(list => list.filter(i => i.id !== id));
    apiPost('/share-inbox/dismiss', { id }).catch(e => console.warn('Could not remove the share', e));
  };

  return (
    <>
      {items.map(item => (
        <div key={item.id} className={styles.inbox} role="status">
          <span><b>{t.inboxFrom(item.from_name, item.count)}</b><small>{item.from_email}</small></span>
          <a className={extras.secondary} href={`/share/${item.token}`}>{t.inboxOpen}</a>
          <button type="button" className={extras.secondary} onClick={() => dismiss(item.id)}>{t.inboxDismiss}</button>
        </div>
      ))}
    </>
  );
}
