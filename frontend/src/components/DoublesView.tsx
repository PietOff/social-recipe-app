import React, { useMemo, useState } from 'react';
import { Recipe } from '../types';
import { useLang } from '../lib/i18n';
import { findDoubles } from '../lib/doubles';
import { recipeKey, thumbnailSrc } from '../lib/recipes';
import extras from './extras.module.css';
import styles from './more.module.css';

interface Props {
  recipes: Recipe[];
  onOpen: (recipe: Recipe) => void;
  onRemove: (recipe: Recipe) => void;
  onClose: () => void;
}

function origin(recipe: Recipe): string {
  try {
    return new URL(recipe.source_url || '').hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

/** Likely doubles side by side; the reader decides what goes. */
export default function DoublesView({ recipes, onOpen, onRemove, onClose }: Props) {
  const { t } = useLang();
  const groups = useMemo(() => findDoubles(recipes), [recipes]);
  // Removing cannot be undone, so it takes a second tap.
  const [asking, setAsking] = useState<string | null>(null);

  return (
    <section className={styles.doubles} aria-label={t.doubles}>
      <div className={styles.doublesHead}>
        <h3>{groups.length ? t.doublesFound(groups.length) : t.doublesNone}</h3>
        <button type="button" className={extras.secondary} onClick={onClose}>{t.close}</button>
      </div>
      {groups.length > 0 && <p>{t.doublesHelp}</p>}
      {groups.map(group => (
        <ul key={group.map(recipeKey).join()}>
          {group.map(recipe => {
            const key = recipeKey(recipe);
            const thumb = thumbnailSrc(recipe);
            return (
              <li key={key}>
                <button type="button" className={styles.doubleOpen} onClick={() => onOpen(recipe)}>
                  <span className={styles.doublePhoto}>{thumb && <img src={thumb} alt="" loading="lazy" referrerPolicy="no-referrer" onError={e => { e.currentTarget.style.display = 'none'; }} />}</span>
                  <span>
                    <b>{recipe.title}</b>
                    <small>{[origin(recipe), t.doubleSize(recipe.ingredients.length, recipe.instructions.length)].filter(Boolean).join(' · ')}</small>
                  </span>
                </button>
                <button
                  type="button"
                  className={`${extras.secondary} ${asking === key ? styles.sure : ''}`}
                  onClick={() => { if (asking === key) { setAsking(null); onRemove(recipe); } else setAsking(key); }}
                >
                  {asking === key ? t.doubleSure : t.doubleRemove}
                </button>
              </li>
            );
          })}
        </ul>
      ))}
    </section>
  );
}
