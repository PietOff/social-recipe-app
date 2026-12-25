import { describe, expect, it } from 'vitest';
import { aisleOf } from '../aisles';
import { addEntry, addExtra, aggregate, EMPTY_LIST, removeExtra, setPlanEntries, toggleChecked } from '../shopping';

describe('aisleOf', () => {
  it.each([
    ['fijngehakte ui', 'produce'], ['rundergehakt', 'meat'], ['Garlic cloves', 'produce'], ['garlic powder', 'spices'],
    ['kokosmelk', 'pantry'], ['volle melk', 'dairy'], ['kookroom', 'dairy'], ['mushrooms', 'produce'], ['olijfolie', 'pantry'],
    ['sojasaus', 'pantry'], ['geitenkaas', 'dairy'], ['eieren', 'dairy'], ['eggplant', 'produce'], ['rode peper', 'produce'],
    ['peper', 'spices'], ['zout', 'spices'], ['unsalted butter', 'dairy'], ['salted butter', 'dairy'], ['spitskool', 'produce'],
    ['chicken thighs, in olive oil', 'meat'], ['diepvries spinazie', 'frozen'], ['burger buns', 'bakery'], ['basmatirijst', 'pantry'],
    ['zoete aardappel', 'produce'], ['wc-papier', 'other'],
  ])('%s -> %s', (item, aisle) => expect(aisleOf(item)).toBe(aisle));
});

const entry = (key: string, amount: string, plan?: string) =>
  ({ key, title: key, factor: 1, ingredients: [{ item: 'kip', amount, unit: 'g' }, { item: 'rijst', amount: '100', unit: 'g' }].slice(0, key === 'b' ? 1 : 2), plan });

describe('groceries from the week menu', () => {
  const W1 = '2026-12-21';
  const W2 = '2026-12-28';

  it('replaces the previous week menu and keeps what was added by hand', () => {
    let list = addExtra(addEntry(EMPTY_LIST, entry('hand', '50')), 'Wc-papier');
    list = setPlanEntries(list, W1, [entry('a', '300', W1)]);
    list = setPlanEntries(list, W2, [entry('b', '200', W2)]);
    expect(list.entries.map(e => e.key)).toEqual(['hand', 'b']);
    expect(aggregate(list).find(i => i.extra)?.name).toBe('Wc-papier');
  });

  it('asks again for what there is more of, and for everything in a new week', () => {
    let list = setPlanEntries(EMPTY_LIST, W1, [entry('a', '300', W1)]);
    list = toggleChecked(toggleChecked(list, 'kip'), 'rijst');
    expect(setPlanEntries(list, W1, [entry('a', '300', W1)]).checked).toEqual(['kip', 'rijst']);
    expect(setPlanEntries(list, W1, [entry('a', '300', W1), entry('b', '200', W1)]).checked).toEqual(['rijst']);
    expect(setPlanEntries(list, W2, [entry('a', '300', W2)]).checked).toEqual([]);
  });

  it('adds and removes own items', () => {
    const list = addExtra(addExtra(EMPTY_LIST, ' Koffie '), 'koffie');
    expect(list.extras).toEqual(['koffie']);
    expect(removeExtra(list, 'koffie').extras).toEqual([]);
    expect(addExtra(EMPTY_LIST, '  ')).toBe(EMPTY_LIST);
  });
});
