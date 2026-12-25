import { describe, expect, it } from 'vitest';
import { buildPrintDocument } from '../printExport';
import { recipe } from './helpers';

const soup = recipe('Soup', ['water'], { tags: ['Dinner', 'Italian'] });
const cake = recipe('Cake <b>', ['flour'], { tags: ['Dessert', 'Dutch'] });

describe('buildPrintDocument', () => {
  it('makes a book of only the given recipes, with links from the contents', () => {
    const html = buildPrintDocument([soup, cake], { cookbook: true, title: 'Oma & co', subtitle: 'Kerst', lang: 'en' });
    expect(html).toContain('<h1>Oma &amp; co</h1>');
    expect(html).toContain('Kerst');
    expect(html).toContain('Cake &lt;b&gt;');
    expect(html.match(/<article/g)).toHaveLength(2);
    for (const [, id] of html.matchAll(/href="#(r\d+)"/g)) expect(html).toContain(`id="${id}"`);
  });

  it('gives a chapter its own page from three recipes', () => {
    const three = ['A', 'B', 'C'].map(n => recipe(n, ['x'], { tags: ['Dinner'] }));
    const html = buildPrintDocument([...three, cake], { cookbook: true, lang: 'en' });
    expect(html.match(/<div class="chapter /g)).toHaveLength(1);
  });

  it('writes "salt, to taste" and only the name of the source', () => {
    const html = buildPrintDocument([recipe('X', [], { ingredients: [{ item: 'salt', amount: 'to taste' }], source_url: 'https://www.site.nl/a/very/long/link' })], { lang: 'en' });
    expect(html).toContain('<li>salt, to taste</li>');
    expect(html).toContain('>site.nl</a>');
  });

  it('can do chapters by cuisine, or none', () => {
    expect(buildPrintDocument([soup, cake], { cookbook: true, chapters: 'cuisine', lang: 'en' })).toMatch(/<h3>Italian<\/h3>/);
    const plain = buildPrintDocument([soup, cake], { cookbook: true, chapters: 'none', lang: 'en' });
    expect(plain).not.toContain('class="chapter ');
    expect(plain.indexOf('Cake')).toBeLessThan(plain.indexOf('Soup'));
  });

  it('adds photos, paper size and shared pages only when asked', () => {
    const plain = buildPrintDocument([soup, cake], { lang: 'en' });
    expect(plain).not.toContain('<img');
    expect(plain).not.toContain('size: A5');
    const rich = buildPrintDocument([soup, cake], { lang: 'en', photos: new Map([[soup, '/a?x=1&y=2']]), paper: 'A5', compact: true });
    expect(rich.match(/<img class="photo" src="\/a\?x=1&amp;y=2"/g)).toHaveLength(1);
    expect(rich).toContain('size: A5');
    expect(rich).not.toContain('<div class="page-break">');
  });
});
