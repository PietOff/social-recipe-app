'use client';

import React, { useState, useEffect } from 'react';
import { Recipe } from '../../../types';
import { auth } from '../../../firebase';
import { GoogleAuthProvider, onAuthStateChanged, signInWithPopup } from 'firebase/auth';
import { loadShare } from '../../../lib/shareLink';
import { keepSharedRecipe, thumbnailSrc } from '../../../lib/recipes';
import { displayQuantity } from '../../../lib/quantity';
import { labelText, useLang } from '../../../lib/i18n';

export default function SharePage({ params }: { params: Promise<{ token: string }> }) {
  // Next.js 16 makes route params a Promise; reading `params.token` directly is
  // no longer valid.
  const { token } = React.use(params);
  const { t, lang, setLang } = useLang();
  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [loading, setLoading] = useState(true);
  // 'not-found' is kept as a code so it is shown in the current language.
  const [error, setError] = useState<string | null>(null);
  // Tracked by position in the shared list, not by title: two shared recipes
  // with the same title used to share one "Saved!" state, so saving one
  // marked both and "Save all" skipped the second.
  const [saved, setSaved] = useState<Set<number>>(new Set());
  const [saving, setSaving] = useState<number | null>(null);

  useEffect(() => {
    loadShare(token)
      .then(setRecipes)
      .catch(e => setError(e.message))
      .finally(() => setLoading(false));
  }, [token]);

  // null while the sign-in is still being restored.
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  useEffect(() => onAuthStateChanged(auth, u => setSignedIn(!!u)), []);

  /** Signing in happens here, so the shared recipes are still in front of you after it. */
  const account = async () => {
    await auth.authStateReady();
    return auth.currentUser ?? (await signInWithPopup(auth, new GoogleAuthProvider())).user;
  };

  const keep = async (uid: string, index: number) => {
    await keepSharedRecipe(uid, recipes[index]);
    setSaved(prev => new Set([...prev, index]));
  };

  const saveRecipe = async (index: number) => {
    setSaving(index);
    try {
      await keep((await account()).uid, index);
    } catch (e) {
      console.error(e);
      if ((e as { code?: string }).code !== 'auth/popup-closed-by-user') alert(t.saveFailed);
    } finally {
      setSaving(null);
    }
  };

  const saveAll = async () => {
    try {
      const { uid } = await account();
      const todo = recipes.map((_, i) => i).filter(i => !saved.has(i));
      let done = 0;
      let next = 0;
      let failed = 0;
      setProgress(0);
      const worker = async () => {
        while (next < todo.length) {
          const index = todo[next++];
          try { await keep(uid, index); } catch (e) { console.error(e); failed++; }
          setProgress(++done);
        }
      };
      await Promise.all(Array.from({ length: 8 }, worker));
      if (failed) alert(t.saveFailed);
    } catch (e) {
      console.error(e);
      if ((e as { code?: string }).code !== 'auth/popup-closed-by-user') alert(t.saveFailed);
    } finally {
      setProgress(null);
    }
  };

  if (loading) return (
    <main style={styles.main}>
      <div style={styles.card}>
        <p style={{ opacity: 0.6, textAlign: 'center' }}>{t.loadingShared}</p>
      </div>
    </main>
  );

  if (error) return (
    <main style={styles.main}>
      <div style={styles.card}>
        <h2 style={{ marginBottom: '0.5rem' }}>{t.linkNotFound}</h2>
        <p style={{ opacity: 0.6 }}>{error === 'not-found' ? t.shareNotFound : error}</p>
        <a href="/" style={styles.link}>{t.goToApp}</a>
      </div>
    </main>
  );

  return (
    <main style={styles.main}>
      <header style={styles.header}>
        <button type="button" onClick={() => setLang(lang === 'nl' ? 'en' : 'nl')} style={styles.langToggle} aria-label={t.switchLanguage} title={t.switchLanguage}>
          {lang === 'nl' ? 'EN' : 'NL'}
        </button>
        <a href="/" style={{ textDecoration: 'none' }}>
          <h1 style={styles.logo}>Chef<span style={styles.highlight}>Social</span></h1>
        </a>
        <p style={{ opacity: 0.6, margin: '0.25rem 0 0' }}>
          {t.sharedWithYou(recipes.length)}
        </p>
      </header>

      {recipes.length > 1 && (
        <div style={{ textAlign: 'center', marginBottom: '1.5rem' }}>
          <button onClick={saveAll} disabled={progress !== null || saved.size === recipes.length} style={styles.saveAllBtn}>
            {progress !== null ? t.savingShared(progress, recipes.length)
              : saved.size === recipes.length ? t.saved
                : signedIn === false ? t.signInToSave : t.saveAllToCookbook}
          </button>
        </div>
      )}

      {saved.size > 0 && (
        <p style={{ textAlign: 'center', marginBottom: '1.5rem' }}><a href="/" style={styles.link}>{t.openCookbook} →</a></p>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem', maxWidth: 680, margin: '0 auto' }}>
        {recipes.map((recipe, i) => (
          <div key={i} style={styles.recipeCard}>
            {thumbnailSrc(recipe) && (
              <img src={thumbnailSrc(recipe)} alt={recipe.title} loading="lazy" decoding="async" referrerPolicy="no-referrer" style={styles.image} onError={e => (e.currentTarget.style.display = 'none')} />
            )}
            <div style={{ padding: '1.25rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '1rem' }}>
                <h2 style={{ margin: 0, fontSize: '1.3rem' }}>{recipe.title}</h2>
                <button
                  onClick={() => saveRecipe(i)}
                  disabled={saved.has(i) || saving === i || progress !== null}
                  style={{ ...styles.saveBtn, ...(saved.has(i) ? styles.savedBtn : {}) }}
                >
                  {saved.has(i) ? t.saved : saving === i ? '...' : t.save}
                </button>
              </div>

              <p style={{ opacity: 0.7, margin: '0.5rem 0 0.75rem', fontSize: '0.9rem' }}>{recipe.description}</p>

              <div style={styles.meta}>
                {recipe.prep_time && <span>⏱ {recipe.prep_time}</span>}
                {recipe.cook_time && <span>🔥 {recipe.cook_time}</span>}
                {recipe.servings && <span>👥 {recipe.servings}</span>}
              </div>

              {(recipe.tags || []).length > 0 && (
                <div style={styles.tags}>
                  {(recipe.tags || []).map(tag => <span key={tag} style={styles.tag}>{labelText(tag, lang)}</span>)}
                </div>
              )}

              <details open={recipes.length <= 5}>
                <summary style={styles.summary}>{t.viewRecipe}</summary>
                <div style={styles.split}>
                  <div>
                    <h3 style={styles.sectionTitle}>{t.ingredients}</h3>
                    <ul style={styles.list}>
                      {recipe.ingredients.map((ing, j) => (
                        <li key={j}><b>{displayQuantity(ing, lang)}</b> {ing.item}</li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <h3 style={styles.sectionTitle}>{t.instructions}</h3>
                    <ol style={styles.list}>
                      {recipe.instructions.map((step, j) => <li key={j}>{step}</li>)}
                    </ol>
                  </div>
                </div>
              </details>
            </div>
          </div>
        ))}
      </div>

      <footer style={styles.footer}>
        <a href="/" style={styles.link}>{t.makeYourOwn}</a>
      </footer>
    </main>
  );
}

const styles: Record<string, React.CSSProperties> = {
  main: { minHeight: '100vh', background: 'linear-gradient(135deg, #0a0a1a 0%, #1a1a3e 100%)', color: '#fff', padding: '1.5rem 1rem 3rem', fontFamily: 'system-ui, sans-serif' },
  header: { textAlign: 'center', marginBottom: '2rem', position: 'relative' },
  langToggle: { position: 'absolute', top: 0, right: 0, minWidth: 40, minHeight: 36, padding: '0 0.6rem', borderRadius: '999px', border: '1px solid rgba(255,255,255,0.18)', background: 'rgba(255,255,255,0.06)', color: 'rgba(255,255,255,0.85)', fontSize: '0.78rem', fontWeight: 600, cursor: 'pointer' },
  logo: { fontSize: '2rem', fontWeight: 800, margin: 0, color: '#fff' },
  highlight: { background: 'linear-gradient(90deg, #FF6B35, #FF8E53)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' },
  card: { maxWidth: 480, margin: '4rem auto', background: 'rgba(255,255,255,0.06)', borderRadius: '16px', padding: '2rem', textAlign: 'center' },
  recipeCard: { background: 'rgba(255,255,255,0.06)', borderRadius: '16px', overflow: 'hidden', border: '1px solid rgba(255,255,255,0.1)' },
  image: { width: '100%', height: '200px', objectFit: 'cover' },
  meta: { display: 'flex', gap: '1rem', fontSize: '0.85rem', opacity: 0.7, margin: '0.25rem 0 0.75rem', flexWrap: 'wrap' },
  tags: { display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '1rem' },
  tag: { background: 'rgba(255,255,255,0.15)', padding: '3px 10px', borderRadius: '12px', fontSize: '0.78rem' },
  // Side by side when there is room, stacked on a phone: two fixed columns
  // squeezed ingredients and steps into ~150px each.
  split: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '1rem', marginTop: '0.5rem' },
  summary: { cursor: 'pointer', padding: '0.5rem 0', color: '#FF8E53', fontWeight: 600 },
  sectionTitle: { margin: '0 0 0.5rem', fontSize: '1rem', opacity: 0.9 },
  list: { paddingLeft: '1.2rem', margin: 0, lineHeight: 1.7, fontSize: '0.88rem' },
  saveBtn: { flexShrink: 0, padding: '0.4rem 1rem', borderRadius: '20px', border: 'none', background: 'linear-gradient(90deg, #FF6B35, #FF8E53)', color: '#fff', fontWeight: 600, cursor: 'pointer', fontSize: '0.85rem' },
  savedBtn: { background: 'rgba(255,255,255,0.15)', cursor: 'default' },
  saveAllBtn: { padding: '0.6rem 1.5rem', borderRadius: '24px', border: 'none', background: 'linear-gradient(90deg, #FF6B35, #FF8E53)', color: '#fff', fontWeight: 600, cursor: 'pointer', fontSize: '0.95rem' },
  footer: { textAlign: 'center', marginTop: '3rem' },
  link: { color: '#FF8E53', textDecoration: 'none', fontSize: '0.9rem' },
};
