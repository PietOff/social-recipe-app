import React, { useEffect, useRef, useState } from 'react';
import { useLang } from '../lib/i18n';
import { MAX_SCAN_PAGES } from '../lib/scan';
import pageStyles from '../app/page.module.css';
import extras from './extras.module.css';
import styles from './more.module.css';

interface Props {
  busy: boolean;
  onScan: (photos: File[]) => void;
}

/** Photos of a recipe on paper: pages are collected first, then read together. */
export default function ScanRecipe({ busy, onScan }: Props) {
  const { t } = useLang();
  const [pages, setPages] = useState<Array<{ file: File; url: string }>>([]);
  const urls = useRef<string[]>([]);
  useEffect(() => () => urls.current.forEach(url => URL.revokeObjectURL(url)), []);

  const add = (files: FileList | null) => {
    const room = MAX_SCAN_PAGES - pages.length;
    const next = [...(files ?? [])].slice(0, room).map(file => ({ file, url: URL.createObjectURL(file) }));
    urls.current.push(...next.map(p => p.url));
    setPages(prev => [...prev, ...next]);
  };
  const picker = (label: string, camera: boolean) => (
    <label className={`${extras.secondary} ${styles.file}`}>
      {label}
      <input
        type="file" accept="image/*" multiple={!camera} capture={camera ? 'environment' : undefined}
        disabled={busy || pages.length >= MAX_SCAN_PAGES}
        onChange={e => { add(e.target.files); e.target.value = ''; }}
      />
    </label>
  );

  return (
    <details>
      <summary>📷 {t.scanTitle}</summary>
      <div>
        <p>{t.scanHelp(MAX_SCAN_PAGES)}</p>
        <div className={styles.sites}>
          {picker(t.scanCamera, true)}
          {picker(t.scanPhotos, false)}
        </div>
        {pages.length > 0 && (
          <>
            <div className={styles.pages}>
              {pages.map((page, i) => (
                <figure key={page.url}>
                  <img src={page.url} alt={t.scanPage(i + 1)} />
                  <button type="button" aria-label={t.scanRemove(i + 1)} disabled={busy} onClick={() => setPages(prev => prev.filter(p => p !== page))}>×</button>
                </figure>
              ))}
            </div>
            <button type="button" className={pageStyles.button} disabled={busy} onClick={() => onScan(pages.map(p => p.file))}>
              {busy ? t.scanBusy : t.scanRead(pages.length)}
            </button>
          </>
        )}
      </div>
    </details>
  );
}
