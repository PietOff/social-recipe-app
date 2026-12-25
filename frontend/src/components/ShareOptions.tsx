import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Recipe } from '../types';
import { apiPost } from '../lib/api';
import { cuisineCategories, cuisineOf, mealCategories, mealsOf, Meal } from '../lib/categories';
import { localizeError } from '../lib/errors';
import { labelText, useLang } from '../lib/i18n';
import { exportRecipesToPdf, loadPhotos } from '../lib/printExport';
import { thumbnailSrc } from '../lib/recipes';
import { createShare } from '../lib/shareLink';
import { localized } from '../lib/translate';
import extras from './extras.module.css';
import styles from './share.module.css';

export type ShareTab = 'link' | 'person' | 'book';

interface Props {
  recipes: Recipe[];
  /** Picked by the reader; null when the dialog was opened for the whole cookbook. */
  chosen: Recipe[] | null;
  tab: ShareTab;
  /** Null when signed out: a PDF still works then. */
  uid: string | null;
  onClose: () => void;
}

/** Above this many, photos start off: they take minutes and a lot of memory. */
const PHOTOS_BY_DEFAULT = 150;

export default function ShareOptions({ recipes, chosen, tab: firstTab, uid, onClose }: Props) {
  const { t, lang } = useLang();
  const dialog = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState<ShareTab>(firstTab);
  const [scope, setScope] = useState(chosen ? 'chosen' : 'all');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** One link serves both ways of sharing, as long as the choice stays the same. */
  const [made, setMade] = useState<{ scope: string; token: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [email, setEmail] = useState('');
  const [sentTo, setSentTo] = useState<string | null>(null);

  const [full, setFull] = useState(!chosen || chosen.length > 1);
  const [title, setTitle] = useState(t.pdfCookbookTitle);
  const [subtitle, setSubtitle] = useState('');
  const [cover, setCover] = useState<string | null>(null);
  const [chapters, setChapters] = useState<'meal' | 'cuisine' | 'none'>('meal');
  const [paper, setPaper] = useState<'A4' | 'A5'>('A4');
  const [compact, setCompact] = useState(false);
  const [photoChoice, setPhotoChoice] = useState<boolean | null>(null);
  const [loading, setLoading] = useState<[number, number] | null>(null);
  const stop = useRef<AbortController | null>(null);

  useEffect(() => {
    dialog.current?.showModal();
    return () => stop.current?.abort();
  }, []);

  const picked = useMemo(() => {
    if (scope === 'chosen') return chosen ?? [];
    if (scope.startsWith('meal:')) return recipes.filter(r => mealsOf(r).includes(scope.slice(5) as Meal));
    if (scope.startsWith('cuisine:')) return recipes.filter(r => cuisineOf(r) === scope.slice(8));
    return recipes;
  }, [scope, chosen, recipes]);
  const photos = photoChoice ?? picked.length <= PHOTOS_BY_DEFAULT;
  const token = made?.scope === scope ? made.token : null;
  const link = token ? `${window.location.origin}/share/${token}` : null;

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(localizeError(e instanceof Error ? e.message : String(e), lang));
    } finally {
      setBusy(false);
    }
  };
  const makeLink = async () => {
    if (token) return token;
    const fresh = await createShare(uid!, picked);
    setMade({ scope, token: fresh });
    return fresh;
  };
  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch { /* the link stays in view to copy by hand */ }
  };
  const send = () => run(async () => {
    setSentTo(null);
    const to = email.trim();
    await apiPost('/send-share', { email: to, token: await makeLink(), count: picked.length });
    setSentTo(to);
    setEmail('');
  });
  const makePdf = () => run(async () => {
    const list = picked.map(r => localized(r, lang));
    stop.current = new AbortController();
    const { signal } = stop.current;
    const loaded = photos ? await loadPhotos(list, thumbnailSrc, (a, b) => setLoading([a, b]), signal) : undefined;
    setLoading(null);
    if (signal.aborted) return;
    exportRecipesToPdf(list, {
      cookbook: full, title: full ? title.trim() || t.pdfCookbookTitle : undefined, subtitle: subtitle.trim(),
      coverPhoto: cover ?? undefined, chapters, photos: loaded, compact, paper, lang,
    });
  });

  const count = (n: number) => ` (${n})`;
  const primary = styles.primary;

  return (
    <dialog ref={dialog} className={styles.dialog} aria-label={t.shareOrBook} onClose={onClose}
      onClick={e => { if (e.target === dialog.current) dialog.current?.close(); }}>
      <div className={styles.body}>
        <div className={styles.head}>
          <h2>{t.shareOrBook}</h2>
          <button type="button" className={styles.close} aria-label={t.close} onClick={() => dialog.current?.close()}>×</button>
        </div>

        <label className={extras.field}>
          {t.shareWhich}
          <select value={scope} disabled={busy} onChange={e => { setScope(e.target.value); setSentTo(null); setError(null); }}>
            {chosen && <option value="chosen">{(chosen.length === 1 ? chosen[0].title : t.shareChosen) + count(chosen.length)}</option>}
            <option value="all">{t.shareWhole + count(recipes.length)}</option>
            <optgroup label={t.shareByMeal}>
              {mealCategories(recipes).map(c => <option key={c.value} value={`meal:${c.value}`}>{labelText(c.value, lang) + count(c.count)}</option>)}
            </optgroup>
            <optgroup label={t.shareByCuisine}>
              {cuisineCategories(recipes).map(c => <option key={c.value} value={`cuisine:${c.value}`}>{labelText(c.value, lang) + count(c.count)}</option>)}
            </optgroup>
          </select>
        </label>

        <div className={styles.tabs} role="group">
          {([['link', '🔗', t.shareTabLink], ['person', '👤', t.shareTabPerson], ['book', '📖', t.shareTabBook]] as const).map(([id, icon, name]) => (
            <button key={id} type="button" aria-pressed={tab === id} disabled={busy} onClick={() => { setTab(id); setError(null); }}>
              <span aria-hidden>{icon}</span>{name}
            </button>
          ))}
        </div>

        {tab !== 'book' && !uid && <p>{t.errSignInToShare}</p>}

        {tab === 'link' && uid && (
          <>
            <p>{t.shareLinkHelp}</p>
            {link ? (
              <>
                <input className={styles.link} readOnly value={link} aria-label={t.shareTabLink} onFocus={e => e.currentTarget.select()} />
                <div className={styles.actions}>
                  {typeof navigator.share === 'function' && (
                    <button type="button" className={primary} onClick={() => { navigator.share({ title: 'ChefSocial', text: t.sharedText(picked.length), url: link }).catch(() => {}); }}>{t.shareSend}</button>
                  )}
                  <button type="button" className={extras.secondary} onClick={() => void copy()}>{copied ? t.copied : t.copy}</button>
                </div>
              </>
            ) : (
              <button type="button" className={primary} disabled={busy || picked.length === 0} onClick={() => void run(async () => { await makeLink(); })}>{busy ? t.creatingLink : t.shareMakeLink}</button>
            )}
          </>
        )}

        {tab === 'person' && uid && (
          <form onSubmit={e => { e.preventDefault(); void send(); }}>
            <p>{t.sharePersonHelp}</p>
            <label className={extras.field}>
              {t.sharePersonEmail}
              <input type="email" required value={email} autoCapitalize="none" autoComplete="off" onChange={e => setEmail(e.target.value)} />
            </label>
            <button className={primary} disabled={busy || picked.length === 0}>{busy ? t.sharePersonBusy : t.sharePersonSend}</button>
            {sentTo && <p role="status" className={styles.done}>{t.sharePersonDone(sentTo)}</p>}
          </form>
        )}

        {tab === 'book' && (
          <form onSubmit={e => { e.preventDefault(); void makePdf(); }}>
            <label className={extras.field}>
              {t.bookStyle}
              <select value={full ? 'full' : 'loose'} onChange={e => setFull(e.target.value === 'full')}>
                <option value="full">{t.bookFull}</option>
                <option value="loose">{t.bookLoose}</option>
              </select>
            </label>
            {full && (
              <>
                <label className={extras.field}>{t.bookTitle}<input value={title} maxLength={80} onChange={e => setTitle(e.target.value)} /></label>
                <label className={extras.field}>{t.bookSubtitle}<input value={subtitle} maxLength={120} placeholder={t.bookSubtitleHint} onChange={e => setSubtitle(e.target.value)} /></label>
                <div className={extras.field}>
                  {t.bookCover}
                  <div className={styles.cover}>
                    {cover && <img src={cover} alt="" />}
                    <label className={`${extras.secondary} ${styles.file}`}>
                      {t.bookCoverPick}
                      <input type="file" accept="image/*" aria-label={t.bookCoverPick} onChange={e => { const f = e.target.files?.[0]; if (f) setCover(URL.createObjectURL(f)); }} />
                    </label>
                    {cover && <button type="button" className={extras.secondary} onClick={() => setCover(null)}>{t.bookCoverRemove}</button>}
                  </div>
                </div>
                <label className={extras.field}>
                  {t.bookChapters}
                  <select value={chapters} onChange={e => setChapters(e.target.value as typeof chapters)}>
                    <option value="meal">{t.bookByMeal}</option>
                    <option value="cuisine">{t.bookByCuisine}</option>
                    <option value="none">{t.bookByName}</option>
                  </select>
                </label>
              </>
            )}
            <label className={extras.field}>
              {t.bookPaper}
              <select value={paper} onChange={e => setPaper(e.target.value as typeof paper)}><option>A4</option><option>A5</option></select>
            </label>
            <label className={styles.check}><input type="checkbox" checked={photos} onChange={e => setPhotoChoice(e.target.checked)} />{t.bookPhotos}</label>
            {photos && picked.length > PHOTOS_BY_DEFAULT && <p className={styles.hint}>{t.bookPhotosMany}</p>}
            <label className={styles.check}><input type="checkbox" checked={compact} onChange={e => setCompact(e.target.checked)} />{t.bookCompact}</label>
            <button className={primary} disabled={busy || picked.length === 0}>{loading ? t.bookLoading(...loading) : t.bookMake}</button>
            <p className={styles.hint}>{t.bookHelp}</p>
          </form>
        )}

        {error && <p role="alert" className={styles.error}>{error}</p>}
      </div>
    </dialog>
  );
}
