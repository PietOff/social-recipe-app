import React, { useState } from 'react';
import { useLang } from '../lib/i18n';
import { CollectionVideo } from '../hooks/useCollectionImport';
import { clipperBookmark, readExport, readPasted, RECIPE_SITES } from '../lib/paste';
import { PICKS } from '../lib/picks';
import ScanRecipe from './ScanRecipe';
import pageStyles from '../app/page.module.css';
import extras from './extras.module.css';
import styles from './more.module.css';

interface Props {
  busy: boolean;
  onLink: (url: string) => void;
  onLinks: (items: CollectionVideo[], title: string) => void;
  onText: (text: string) => void;
  onScan: (photos: File[]) => void;
  /** Importing several at once saves to the account, so it needs one. */
  signedIn: boolean;
}

/** Other ways to add a recipe than one link: text, many links, or browsing. */
export default function MoreWays({ busy, onLink, onLinks, onText, onScan, signedIn }: Props) {
  const { t } = useLang();
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  const [message, setMessage] = useState('');
  const [copied, setCopied] = useState(false);

  const bulk = (items: CollectionVideo[], title: string) => {
    if (!signedIn) { setMessage(t.bulkNeedsSignIn); return; }
    onLinks(items, title);
  };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setMessage('');
    const pasted = readPasted(text);
    if (pasted.kind === 'link') onLink(pasted.url);
    else if (pasted.kind === 'links') bulk(pasted.items, t.pastedLinks);
    else onText(pasted.text);
  };
  const openFiles = async (files: FileList | null) => {
    setMessage('');
    const items = (await Promise.all([...(files ?? [])].map(async f => readExport(await f.text())))).flat();
    if (items.length === 0) setMessage(t.exportEmpty);
    else bulk(items, t.savedPosts);
  };
  const copyBookmark = async () => {
    try {
      await navigator.clipboard.writeText(clipperBookmark(window.location.origin));
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch { /* clipboard blocked */ }
  };

  return (
    <div className={styles.ways}>
      <ScanRecipe busy={busy} onScan={onScan} />

      <details>
        <summary>⭐ {t.picksTitle}</summary>
        <div>
          <p>{t.picksHelp}</p>
          <div className={styles.sites}>
            {PICKS.map(({ site, items }) => (
              <button key={site} type="button" className={pageStyles.filterChip} disabled={busy} onClick={() => bulk(items, site)}>{site} ({items.length})</button>
            ))}
          </div>
          {message && <p role="status">{message}</p>}
        </div>
      </details>

      <details>
        <summary>📋 {t.pasteTitle}</summary>
        <form onSubmit={submit}>
          <p>{t.pasteHelp}</p>
          <textarea value={text} onChange={e => setText(e.target.value)} rows={7} placeholder={t.pastePlaceholder} aria-label={t.pasteTitle} />
          <button type="submit" className={pageStyles.button} disabled={busy || !text.trim()}>{busy ? t.extracting : t.getRecipe}</button>
          {message && <p role="status">{message}</p>}
        </form>
      </details>

      <details>
        <summary>📥 {t.bulkTitle}</summary>
        <div>
          <p>{t.bulkHelp}</p>
          <ol>{t.bulkSteps.map(step => <li key={step}>{step}</li>)}</ol>
          <label className={`${extras.secondary} ${styles.file}`}>
            {t.bulkChoose}
            <input type="file" multiple accept=".json,.html,.htm,.txt,application/json,text/html,text/plain" onChange={e => { void openFiles(e.target.files); e.target.value = ''; }} />
          </label>
          {message && <p role="status">{message}</p>}
        </div>
      </details>

      <details>
        <summary>🔎 {t.sitesTitle}</summary>
        <div>
          <p>{t.sitesHelp}</p>
          <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder={t.sitesPlaceholder} aria-label={t.sitesPlaceholder} />
          <div className={styles.sites}>
            {RECIPE_SITES.map(site => (
              <a key={site.name} className={pageStyles.filterChip} href={site.search(encodeURIComponent(query.trim()))} target="_blank" rel="noopener noreferrer">{site.name}</a>
            ))}
          </div>
          <h3>{t.clipperTitle}</h3>
          <p>{t.clipperHelp}</p>
          <ol>{t.clipperSteps.map(step => <li key={step}>{step}</li>)}</ol>
          <button type="button" className={extras.secondary} onClick={copyBookmark}>{copied ? t.copied : t.clipperCopy}</button>
        </div>
      </details>
    </div>
  );
}
