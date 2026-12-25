import { describe, expect, it } from 'vitest';
import { Recipe } from '../../types';
import { findDouble, findDoubles } from '../doubles';
import { fitWithin } from '../scan';

const r = (id: string, title: string, items: string, created_at = 0) =>
  ({ id, title, created_at, ingredients: items.split(', ').map(item => ({ item })), instructions: [] }) as unknown as Recipe;

const REEL = r('a', 'Creamy Garlic Mushroom Chicken', 'Chicken Breasts, Flour, Salt, Garlic Powder, Black Pepper, Olive Oil, Butter, Baby Button Mushrooms, Heavy Cream, Chicken Stock, Parmesan, Garlic, Fresh Parsley, Fresh Chives, Lemon Juice', 2);
const REPOST = r('b', 'Creamy Garlic Mushroom Chicken', 'chicken breast, flour, salt, garlic powder, black pepper, olive oil, butter, baby button mushrooms, heavy cream, chicken stock, parmesan cheese, garlic, fresh parsley, fresh chives, lemon juice', 1);

describe('findDoubles', () => {
  it('finds a recipe that was posted again under another link', () => {
    expect(findDoubles([REEL, REPOST]).map(g => g.map(x => x.id))).toEqual([['b', 'a']]);
    expect(findDouble(REPOST, [REEL])).toBe(REEL);
    expect(findDouble(REEL, [REEL])).toBeNull();
  });

  it('leaves different recipes for the same or a similar dish alone', () => {
    const a = r('1', 'Shakshuka', 'eggs, tomatoes, red pepper, onion, garlic, cumin, coriander');
    const b = r('2', 'Shakshuka', 'eggs, tomatoes, feta, spinach, harissa, chickpeas, yoghurt');
    const c = r('3', 'Spaghetti Carbonara', 'spaghetti, eggs, pancetta, parmesan');
    const d = r('4', 'Chicken Alfredo', 'penne, chicken, cream, parmesan');
    const e = r('5', 'Vegan Chilli', 'beans, tomatoes, onion, garlic, cumin, paprika, corn');
    const f = r('6', 'Tomato Soup', 'beans, tomatoes, onion, garlic, cumin, paprika, corn');
    expect(findDoubles([a, b, c, d, e, f])).toEqual([]);
  });
});

describe('fitWithin', () => {
  it('makes a photo smaller and never larger', () => {
    expect(fitWithin(3024, 4032, 1800)).toEqual({ width: 1350, height: 1800 });
    expect(fitWithin(800, 600, 1800)).toEqual({ width: 800, height: 600 });
  });
});
