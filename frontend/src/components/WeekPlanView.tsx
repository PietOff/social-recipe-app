import React, { useEffect, useMemo, useState } from 'react';
import { Recipe } from '../types';
import { Lang, useLang } from '../lib/i18n';
import { totalMinutes } from '../lib/labels';
import { hasCurrentNutrition } from '../lib/nutrition';
import { parseHave } from '../lib/pantry';
import {
  addAvoid, addDays, addMeal, avoidableIngredients, candidates, fillWeek, fromDay, MealPlan, mealRecipe, openDays, PLAN_FILTERS, planEntries,
  rankFor, removeAvoid, removeMeal, replanAvoided, swapMeal, toDay, toggleOff, updateMeal, weekDays, weekStart,
} from '../lib/plan';
import { recipeKey, thumbnailSrc } from '../lib/recipes';
import { matchesQuery } from '../lib/search';
import { localized } from '../lib/translate';
import pageStyles from '../app/page.module.css';
import extras from './extras.module.css';
import styles from './week.module.css';

interface Props {
  plan: MealPlan;
  recipes: Recipe[];
  onChange: (update: (plan: MealPlan) => MealPlan) => void;
  onOpen: (recipe: Recipe, people: number) => void;
  /** Monday of the week shown; null for the current one. */
  week: string | null;
  onWeek: (monday: string) => void;
  /** Puts the rest of the week that starts on this Monday on the shopping list. */
  onShop: (monday: string) => void;
}

/** "vrijdag 25 dec" */
export function dayLabel(day: string, lang: Lang): string {
  return fromDay(day).toLocaleDateString(lang === 'nl' ? 'nl-NL' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'short' });
}

function facts(recipe: Recipe, minutes: (n: number) => string): string {
  const total = totalMinutes(recipe);
  return [
    total ? minutes(total) : '',
    hasCurrentNutrition(recipe) ? `${recipe.nutrition?.kcal} kcal` : '',
  ].filter(Boolean).join(' · ');
}

function Photo({ recipe, className }: { recipe: Recipe; className: string }) {
  const [failed, setFailed] = useState(false);
  const src = thumbnailSrc(recipe);
  return (
    <span className={className}>
      {src && !failed
        ? <img src={src} alt="" loading="lazy" draggable={false} referrerPolicy="no-referrer" onError={() => setFailed(true)} />
        : '🍳'}
    </span>
  );
}

function Stepper({ value, onChange, small }: { value: number; onChange: (n: number) => void; small?: boolean }) {
  const { t } = useLang();
  return (
    <span className={styles.stepper} role="group" aria-label={t.planPeople}>
      <button type="button" onClick={() => onChange(value - 1)} disabled={value <= 1} aria-label={t.fewerPeople}>−</button>
      {small ? <span className={styles.few} aria-label={t.peopleCount(value)}>👥 {value}</span> : <span>{t.peopleCount(value)}</span>}
      <button type="button" onClick={() => onChange(value + 1)} disabled={value >= 20} aria-label={t.morePeople}>+</button>
    </span>
  );
}

/** Full-screen panel; Escape and × close it, and the page behind stays put. */
function Panel({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const { t } = useLang();
  const close = React.useRef(onClose);
  useEffect(() => { close.current = onClose; });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close.current(); };
    const { overflow } = document.body.style;
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = overflow;
      document.removeEventListener('keydown', onKey);
    };
  }, []);
  return (
    <div className={extras.cookOverlay} role="dialog" aria-modal="true" aria-label={title}>
      <div className={extras.cookHeader}>
        <h2 className={styles.panelTitle}>{title}</h2>
        <button type="button" className={extras.cookClose} onClick={onClose} aria-label={t.close}>×</button>
      </div>
      {children}
    </div>
  );
}

function RecipePicker({ day, recipes, plan, onPick, onClose }: {
  day: string; recipes: Recipe[]; plan: MealPlan; onPick: (r: Recipe) => void; onClose: () => void;
}) {
  const { t, lang } = useLang();
  const [query, setQuery] = useState('');
  // Ranked once, so the list does not reshuffle while it is open.
  const [ranked] = useState(() => {
    const best = rankFor(day, recipes, plan);
    const seen = new Set(best);
    return [...best, ...recipes.filter(r => !seen.has(r))];
  });
  const shown = query.trim() ? recipes.filter(r => matchesQuery(r, query)) : ranked;
  return (
    <Panel title={t.chooseDish(dayLabel(day, lang))} onClose={onClose}>
      <input
        className={styles.search}
        value={query}
        onChange={e => setQuery(e.target.value)}
        placeholder={t.searchPlaceholder}
        aria-label={t.searchPlaceholder}
      />
      <ul className={styles.pickList}>
        {shown.slice(0, 80).map(r => (
          <li key={recipeKey(r)}>
            <button type="button" onClick={() => onPick(r)}>
              <Photo recipe={r} className={styles.thumb} />
              <span className={styles.mealText}>
                <span className={styles.mealTitle}>{localized(r, lang).title}</span>
                <span className={styles.facts}>{facts(r, t.minutes)}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {shown.length === 0 && <p className={extras.empty}>{t.noMatch}</p>}
    </Panel>
  );
}

const SWIPE_PX = 90;

/** One suggestion at a time: right plans it for the next open day, left skips. */
function SwipePicker({ days, recipes, plan, onPick, onClose }: {
  days: string[]; recipes: Recipe[]; plan: MealPlan; onPick: (day: string, r: Recipe) => void; onClose: () => void;
}) {
  const { t, lang } = useLang();
  const [seen, setSeen] = useState<Set<string>>(new Set());
  const [drag, setDrag] = useState<{ startX: number; dx: number } | null>(null);
  const day = days[0];
  // Ranked again for each day, so the choice for Monday counts on Tuesday.
  const ranked = useMemo(() => (day ? rankFor(day, recipes, plan) : []), [day]); // eslint-disable-line react-hooks/exhaustive-deps
  const current = ranked.find(r => !seen.has(recipeKey(r)));

  useEffect(() => { if (!day) onClose(); }, [day, onClose]);
  if (!day) return null;

  const decide = (yes: boolean) => {
    setDrag(null);
    if (!current) return;
    setSeen(prev => new Set(prev).add(recipeKey(current)));
    if (yes) onPick(day, current);
  };
  const dx = drag?.dx ?? 0;

  return (
    <Panel title={t.swipeFor(dayLabel(day, lang))} onClose={onClose}>
      {current ? (
        <>
          <div
            key={recipeKey(current)}
            className={styles.swipeCard}
            style={{ transform: `translateX(${dx}px) rotate(${dx / 25}deg)`, transition: drag ? 'none' : undefined }}
            onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); setDrag({ startX: e.clientX, dx: 0 }); }}
            onPointerMove={e => setDrag(d => (d ? { ...d, dx: e.clientX - d.startX } : d))}
            onPointerUp={() => (Math.abs(dx) > SWIPE_PX ? decide(dx > 0) : setDrag(null))}
            onPointerCancel={() => setDrag(null)}
          >
            <Photo recipe={current} className={styles.swipePhoto} />
            <h3>{localized(current, lang).title}</h3>
            <p className={styles.facts}>{facts(current, t.minutes)}</p>
          </div>
          <div className={extras.cookNav}>
            <button type="button" className={extras.cookNavButton} onClick={() => decide(false)}>{t.swipeNo}</button>
            <button type="button" className={`${extras.cookNavButton} ${extras.cookNavPrimary}`} onClick={() => decide(true)}>{t.swipeYes}</button>
          </div>
        </>
      ) : (
        <p className={extras.empty}>{t.swipeDone}</p>
      )}
    </Panel>
  );
}

/** The week menu: seven days, filled from the cookbook by hand or in one go. */
export default function WeekPlanView({ plan, recipes, onChange, onOpen, onShop, week, onWeek }: Props) {
  const { t, lang } = useLang();
  const today = toDay(new Date());
  const thisMonday = weekStart(today);
  const monday = week ?? thisMonday;
  const [picking, setPicking] = useState<string | null>(null);
  const [swiping, setSwiping] = useState(false);

  const [draft, setDraft] = useState('');
  // What the last "no" changed, with the plan from before it to go back to.
  const [rethought, setRethought] = useState<{ text: string; before: MealPlan } | null>(null);

  const avoidAndRethink = (text: string) => {
    const wanted = addAvoid(plan, text);
    setDraft('');
    if (wanted === plan) return;
    const { plan: next, replaced, removed } = replanAvoided(wanted, recipes, today);
    onChange(() => next);
    setRethought({ text: t.rethought(parseHave(text).join(', '), replaced, removed), before: plan });
  };

  const days = weekDays(monday);
  const open = openDays(plan, monday, today);
  const fitting = useMemo(
    () => candidates(recipes, plan).length,
    // Only the preferences matter here, not what is planned.
    [recipes, plan.filters, plan.avoid], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const dishes = planEntries(plan, recipes, monday, today).length;
  const heading = monday === thisMonday ? t.thisWeek
    : monday === addDays(thisMonday, 7) ? t.nextWeek
      : t.weekOf(fromDay(monday).toLocaleDateString(lang === 'nl' ? 'nl-NL' : 'en-GB', { day: 'numeric', month: 'long' }));

  if (recipes.length === 0) {
    return (
      <div className={pageStyles.recipeCard}>
        <h2>{t.planTitle}</h2>
        <p className={extras.empty}>{t.planEmptyCookbook}</p>
      </div>
    );
  }

  return (
    <div className={pageStyles.recipeCard}>
      <div className={styles.weekHeader}>
        <button type="button" className={extras.stepperButton} onClick={() => onWeek(addDays(monday, -7))} aria-label={t.previousWeekLabel}>‹</button>
        <h2>{heading}</h2>
        <button type="button" className={extras.stepperButton} onClick={() => onWeek(addDays(monday, 7))} aria-label={t.nextWeekLabel}>›</button>
      </div>

      <details className={styles.preferences}>
        <summary>{t.planPreferences}<span>{t.planCandidates(fitting)}</span></summary>
        <div className={styles.preferenceBody}>
          <Stepper value={plan.people} onChange={people => onChange(p => ({ ...p, people }))} />
          <div className={styles.filters}>
            {PLAN_FILTERS.map(filter => {
              const on = plan.filters.includes(filter);
              return (
                <button
                  key={filter}
                  type="button"
                  aria-pressed={on}
                  className={`${pageStyles.filterChip} ${on ? pageStyles.filterChipActive : ''}`}
                  onClick={() => onChange(p => ({ ...p, filters: on ? p.filters.filter(f => f !== filter) : [...p.filters, filter] }))}
                >
                  {t.planFilters[filter]}
                </button>
              );
            })}
          </div>
          <div className={styles.avoid}>
            <h3 id="avoid-title">{t.planAvoid}</h3>
            {parseHave(plan.avoid).length > 0 && (
              <div className={extras.chips} style={{ margin: 0 }}>
                {parseHave(plan.avoid).map(entry => (
                  <span key={entry} className={extras.chip}>
                    {entry}
                    <button type="button" onClick={() => onChange(p => removeAvoid(p, entry))} aria-label={`${t.removeFromList}: ${entry}`}>×</button>
                  </span>
                ))}
              </div>
            )}
            <form className={extras.addItem} style={{ margin: 0 }} onSubmit={e => { e.preventDefault(); avoidAndRethink(draft); }}>
              <input value={draft} onChange={e => setDraft(e.target.value)} placeholder={t.planAvoidPlaceholder} aria-labelledby="avoid-title" enterKeyHint="done" />
              <button type="submit" className={extras.secondary} disabled={!draft.trim()}>{t.add}</button>
            </form>
            <small>{t.planAvoidNote}</small>
          </div>
        </div>
      </details>

      {rethought && (
        <div className={styles.notice} role="status">
          <span>{rethought.text}</span>
          <button type="button" className={extras.linkButton} onClick={() => { const { before } = rethought; onChange(() => before); setRethought(null); }}>{t.undo}</button>
          <button type="button" className={extras.linkButton} onClick={() => setRethought(null)} aria-label={t.close}>×</button>
        </div>
      )}

      {open.length > 0 && (fitting > 0 ? (
        <div className={styles.actions}>
          <button type="button" className={pageStyles.button} onClick={() => onChange(p => fillWeek(p, recipes, monday, today))}>{t.fillWeek}</button>
          <button type="button" className={extras.secondary} onClick={() => setSwiping(true)}>{t.swipePick}</button>
        </div>
      ) : (
        <p className={pageStyles.serverHint} role="status">{t.planNoCandidates}</p>
      ))}

      <ol className={styles.days}>
        {days.map(day => {
          const meals = plan.meals.filter(m => m.date === day);
          const past = day < today;
          const off = plan.off.includes(day);
          return (
            <li key={day} className={`${styles.day} ${past ? styles.past : ''}`}>
              <div className={styles.dayHeader}>
                <h3>{dayLabel(day, lang)}{day === today && <span>{t.today}</span>}</h3>
                {!past && (
                  <div>
                    {!off && <button type="button" className={extras.linkButton} onClick={() => setPicking(day)}>{t.addDish}</button>}
                    {meals.length === 0 && (
                      <button type="button" className={extras.linkButton} onClick={() => onChange(p => toggleOff(p, day))}>
                        {off ? t.dayOffUndo : t.dayOff}
                      </button>
                    )}
                  </div>
                )}
              </div>
              {meals.map(meal => {
                const recipe = mealRecipe(meal, recipes);
                const title = recipe ? localized(recipe, lang).title : meal.title;
                return (
                  <div key={meal.id} className={styles.meal}>
                    <button type="button" className={styles.mealMain} disabled={!recipe} onClick={() => recipe && onOpen(recipe, meal.people)}>
                      {recipe ? <Photo recipe={recipe} className={styles.thumb} /> : <span className={styles.thumb}>🍳</span>}
                      <span className={styles.mealText}>
                        <span className={styles.mealTitle}>{title}</span>
                        {recipe && <span className={styles.facts}>{facts(recipe, t.minutes)}</span>}
                      </span>
                    </button>
                    {!past && (
                      <div className={styles.mealTools}>
                        <Stepper small value={meal.people} onChange={people => onChange(p => updateMeal(p, meal.id, { people }))} />
                        <span className={styles.mealIcons}>
                          <button type="button" onClick={() => onChange(p => swapMeal(p, meal.id, recipes))} aria-label={`${t.swapDish}: ${title}`} title={t.swapDish}>🔄</button>
                          {recipe && (
                            <span className={styles.move} title={t.notThisIngredient}>
                              🚫
                              <select
                                value=""
                                aria-label={`${t.notThisIngredient}: ${title}`}
                                onChange={e => { if (e.target.value) avoidAndRethink(e.target.value); }}
                              >
                                <option value="">{t.notThisIngredient}</option>
                                {avoidableIngredients(localized(recipe, lang)).map(name => <option key={name} value={name}>{name}</option>)}
                              </select>
                            </span>
                          )}
                          <span className={styles.move} title={t.moveDish}>
                            📅
                            <select
                              value={meal.date}
                              aria-label={`${t.moveDish}: ${title}`}
                              onChange={e => { const date = e.target.value; onChange(p => updateMeal(p, meal.id, { date })); }}
                            >
                              {Array.from({ length: 14 }, (_, i) => addDays(monday, i)).filter(d => d >= today).map(d => (
                                <option key={d} value={d}>{dayLabel(d, lang)}</option>
                              ))}
                            </select>
                          </span>
                          <button type="button" onClick={() => onChange(p => removeMeal(p, meal.id))} aria-label={`${t.removeDish}: ${title}`} title={t.removeDish}>×</button>
                        </span>
                      </div>
                    )}
                  </div>
                );
              })}
              {off && meals.length === 0 && <p className={styles.facts}>{t.dayOff}</p>}
            </li>
          );
        })}
      </ol>

      {dishes > 0 && (
        <button type="button" className={pageStyles.saveButton} onClick={() => onShop(monday)}>{t.planToShopping(dishes)}</button>
      )}

      {picking && (
        <RecipePicker
          day={picking}
          recipes={recipes}
          plan={plan}
          onPick={r => { const day = picking; onChange(p => addMeal(p, day, r)); setPicking(null); }}
          onClose={() => setPicking(null)}
        />
      )}
      {swiping && (
        <SwipePicker
          days={open}
          recipes={recipes}
          plan={plan}
          onPick={(day, r) => onChange(p => addMeal(p, day, r))}
          onClose={() => setSwiping(false)}
        />
      )}
    </div>
  );
}
