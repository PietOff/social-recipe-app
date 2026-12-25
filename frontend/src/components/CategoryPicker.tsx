import React, { useState } from 'react';
import { labelText, useLang } from '../lib/i18n';
import { Category, Meal, MealCategory } from '../lib/categories';
import { LabelFacet } from '../lib/labels';
import { thumbnailSrc } from '../lib/recipes';
import pageStyles from '../app/page.module.css';
import styles from './categories.module.css';

const ICONS: Record<Meal, string> = {
  Breakfast: '🥐', Lunch: '🥪', Dinner: '🍽️', Snack: '🥨', Dessert: '🍰', Appetizer: '🫒', Side: '🥗', Drink: '🥤', Other: '🍳',
};

interface Props {
  meals: MealCategory[];
  meal: Meal | null;
  onMeal: (meal: Meal | null) => void;
  cuisines: Category[];
  cuisine: string | null;
  onCuisine: (cuisine: string | null) => void;
  extras: LabelFacet[];
  chosen: string[];
  onToggleExtra: (value: string) => void;
  total: number;
  /** Chips instead of tiles for the meals. */
  compact: boolean;
}

/** The tile's photo: the first recipe whose photo loads, or just the icon. */
function MealPhoto({ meal }: { meal: MealCategory }) {
  const [tried, setTried] = useState(0);
  const sources = meal.recipes.slice(0, 4).map(thumbnailSrc).filter(Boolean);
  const src = sources[tried];
  return src
    ? <img key={src} src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setTried(n => n + 1)} />
    : null;
}

function Chip({ active, onClick, label, count }: { active: boolean; onClick: () => void; label: string; count?: number }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      className={`${pageStyles.filterChip} ${active ? pageStyles.filterChipActive : ''}`}
      onClick={onClick}
    >
      {label}{count !== undefined && <span className={pageStyles.chipCount}>{count}</span>}
    </button>
  );
}

/** Meal first, then cuisine, then everything else behind "More filters". */
export default function CategoryPicker({
  meals, meal, onMeal, cuisines, cuisine, onCuisine, extras, chosen, onToggleExtra, total, compact,
}: Props) {
  const { t, lang } = useLang();
  const [showExtras, setShowExtras] = useState(false);

  return (
    <div className={styles.picker}>
      {meal === null && !compact ? (
        <div className={styles.tiles} role="group" aria-label={t.browseMeals}>
          {meals.map(m => (
            <button key={m.value} type="button" className={styles.tile} onClick={() => onMeal(m.value)}>
              <MealPhoto meal={m} />
              <span>{ICONS[m.value]} {labelText(m.value, lang)}</span>
              <small>{t.recipeCount(m.count)}</small>
            </button>
          ))}
        </div>
      ) : (
        <div className={pageStyles.filterContainer} role="group" aria-label={t.browseMeals}>
          <Chip active={meal === null} onClick={() => onMeal(null)} label={t.allMeals} count={total} />
          {/* The chosen meal comes first, so it never sits off-screen. */}
          {[...meals].sort((a, b) => Number(b.value === meal) - Number(a.value === meal)).map(m => (
            <Chip key={m.value} active={meal === m.value} onClick={() => onMeal(m.value)} label={`${ICONS[m.value]} ${labelText(m.value, lang)}`} count={m.count} />
          ))}
        </div>
      )}

      {cuisines.length > 1 && (
        <>
          <h3 className={styles.heading}>{t.cuisine}</h3>
          <div className={pageStyles.filterContainer} role="group" aria-label={t.cuisine}>
            <Chip active={cuisine === null} onClick={() => onCuisine(null)} label={t.all} />
            {cuisines.map(c => (
              <Chip key={c.value} active={cuisine === c.value} onClick={() => onCuisine(c.value)} label={labelText(c.value, lang)} count={c.count} />
            ))}
          </div>
        </>
      )}

      {extras.length > 0 && (
        <div>
          <button type="button" className={styles.more} aria-expanded={showExtras} onClick={() => setShowExtras(v => !v)}>
            {t.moreFilters}{chosen.length > 0 && ` (${chosen.length})`} <span aria-hidden="true">{showExtras ? '▴' : '▾'}</span>
          </button>
          {(meal || cuisine || chosen.length > 0) && (
            <button type="button" className={styles.more} onClick={() => onMeal(null)}>{t.clearFilters}</button>
          )}
          {showExtras && (
            <div className={styles.extras}>
              {/* A chosen label stays visible, or it could not be turned off. */}
              {[...chosen.filter(v => !extras.some(f => f.value === v)).map(value => ({ value, count: 0 })), ...extras].map(f => (
                <Chip key={f.value} active={chosen.includes(f.value)} onClick={() => onToggleExtra(f.value)} label={labelText(f.value, lang)} count={f.count} />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
