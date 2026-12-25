import React, { useMemo, useState } from 'react';
import { useLang } from '../lib/i18n';
import { aggregate, ShoppingItem, ShoppingList, toText } from '../lib/shopping';
import { Aisle, AISLES, aisleOf } from '../lib/aisles';
import { formatAmount } from '../lib/scale';
import pageStyles from '../app/page.module.css';
import styles from './extras.module.css';

interface Props {
  list: ShoppingList;
  onToggle: (itemKey: string) => void;
  onRemoveRecipe: (recipeKey: string) => void;
  onUncheckAll: () => void;
  onClear: () => void;
  onAddExtra: (text: string) => void;
  onRemoveExtra: (itemKey: string) => void;
}

/**
 * The combined shopping list. Items from several recipes are merged and
 * quantities of the same unit added up, grouped by supermarket section. Ticking
 * an item moves it to the trolley at the bottom.
 */
export default function ShoppingListView({ list, onToggle, onRemoveRecipe, onUncheckAll, onClear, onAddExtra, onRemoveExtra }: Props) {
  const { t, lang } = useLang();
  const [copied, setCopied] = useState(false);
  const items = useMemo(() => aggregate(list, lang), [list, lang]);
  const [draft, setDraft] = useState('');
  // Still to buy per section, in walking order; ticked items go in the trolley.
  const sections = useMemo(() => {
    const open = new Map<Aisle, ShoppingItem[]>();
    for (const item of items) {
      if (list.checked.includes(item.key)) continue;
      const aisle = aisleOf(item.name);
      open.set(aisle, [...(open.get(aisle) ?? []), item]);
    }
    return AISLES.filter(a => open.has(a)).map(a => ({ title: t.aisles[a], items: open.get(a) ?? [] }));
  }, [items, list.checked, t]);
  const bought = items.filter(item => list.checked.includes(item.key));

  const copy = async () => {
    const text = `${t.shoppingList}\n\n${toText([...sections.flatMap(s => s.items), ...bought], list.checked)}`;
    try {
      if (navigator.share && /Mobi|Android/i.test(navigator.userAgent)) {
        await navigator.share({ title: t.shoppingList, text });
        return;
      }
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* share sheet dismissed or clipboard blocked */
    }
  };

  return (
    <div className={pageStyles.recipeCard}>
      <div className={styles.listHeader}>
        <h2>🛒 {t.shoppingList}</h2>
        {items.length > 0 && (
          <div className={styles.actions}>
            <button type="button" className={pageStyles.textButton} onClick={onUncheckAll} disabled={!list.checked.length}>
              {t.uncheckAll}
            </button>
            <button
              type="button"
              className={pageStyles.textButton}
              onClick={() => { if (confirm(t.confirmClearList)) onClear(); }}
            >
              {t.clearList}
            </button>
            <button type="button" className={pageStyles.button} onClick={copy}>
              {copied ? t.listCopied : t.copyList}
            </button>
          </div>
        )}
      </div>

      <form
        className={styles.addItem}
        onSubmit={e => { e.preventDefault(); onAddExtra(draft); setDraft(''); }}
      >
        <input
          value={draft}
          onChange={e => setDraft(e.target.value)}
          placeholder={t.addItemPlaceholder}
          aria-label={t.addItemPlaceholder}
          enterKeyHint="done"
        />
        <button type="submit" className={styles.secondary} disabled={!draft.trim()}>{t.add}</button>
      </form>

      {items.length === 0 && list.entries.length === 0 ? (
        <p className={styles.empty}>{t.shoppingEmpty}</p>
      ) : (
        <>
          {list.entries.length > 0 && (
            <>
              <p style={{ opacity: 0.6, fontSize: '0.85rem', margin: '0 0 0.5rem' }}>{t.shoppingFrom(list.entries.length)}</p>
              <div className={styles.chips}>
                {list.entries.map(entry => (
                  <span key={entry.key} className={styles.chip}>
                    {entry.title}{entry.factor !== 1 && ` ×${formatAmount(entry.factor, lang)}`}
                    <button
                      type="button"
                      onClick={() => onRemoveRecipe(entry.key)}
                      aria-label={`${t.removeFromList}: ${entry.title}`}
                      title={t.removeFromList}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            </>
          )}

          {[...sections, ...(bought.length ? [{ title: t.inTrolley, items: bought }] : [])].map(section => (
            <section key={section.title}>
              <h3 className={styles.aisle}>{section.title}</h3>
              <ul className={styles.items}>
                {section.items.map(item => {
                  const done = list.checked.includes(item.key);
                  return (
                    <li key={item.key} className={styles.itemRow}>
                      <label className={`${styles.item} ${done ? styles.done : ''}`}>
                        <input type="checkbox" checked={done} onChange={() => onToggle(item.key)} />
                        <span className={styles.itemText}>
                          <span className={styles.itemName}>
                            {item.amounts.length > 0 && <b>{item.amounts.join(' + ')}</b>} {item.name}
                          </span>
                          {list.entries.length > 1 && item.recipes.length > 0 && (
                            <span className={styles.itemFrom}>{item.recipes.join(', ')}</span>
                          )}
                        </span>
                      </label>
                      {item.extra && (
                        <button
                          type="button"
                          className={styles.removeRow}
                          onClick={() => onRemoveExtra(item.key)}
                          aria-label={`${t.removeFromList}: ${item.name}`}
                        >
                          ×
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </>
      )}
    </div>
  );
}
