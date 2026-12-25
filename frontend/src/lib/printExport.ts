import { Recipe, Ingredient } from '../types';
import { getLang, labelText, Lang, STRINGS, Strings } from './i18n';
import { displayQuantity } from './quantity';
import { cuisineOf, MEALS, OTHER_CUISINE } from './categories';

/**
 * PDF / print export.
 *
 * Instead of calling `window.print()` on the live app (dark theme, glass
 * panels, global "nuclear reset" print CSS - fragile and broken in several
 * mobile browsers), we build a clean, self-contained printable document and
 * print it from a hidden same-origin iframe. The browser's print dialog then
 * offers "Save as PDF" everywhere, and the output is identical across views.
 */

export interface ExportOptions {
    /** Cookbook mode: cover page + table of contents + recipes in chapters. */
    cookbook?: boolean;
    /** Second line on the cover, such as a name or an occasion. */
    subtitle?: string;
    /** Address of a photo for the cover. */
    coverPhoto?: string;
    /** What the chapters are; 'none' puts all recipes A-Z. */
    chapters?: 'meal' | 'cuisine' | 'none';
    /** Address of each recipe's photo; recipes without one print without. */
    photos?: Map<Recipe, string>;
    /** Lets short recipes share a page. */
    compact?: boolean;
    paper?: 'A4' | 'A5';
    /** Title used on the cover page / document title. */
    title?: string;
    /** Language of the headings; defaults to the current UI language. */
    lang?: Lang;
}

/** Canonical meal ordering used to arrange cookbook chapters logically. */
const MEAL_ORDER = ['Breakfast', 'Brunch', 'Lunch', 'Dinner', 'Appetizer', 'Snack', 'Dessert', 'Drink'];

const FALLBACK_CATEGORY = 'More Recipes';

function escapeHtml(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function recipeTags(recipe: Recipe): string[] {
    if (recipe.tags && recipe.tags.length > 0) return recipe.tags;
    return recipe.category ? [recipe.category] : [];
}

/** Picks the chapter a recipe belongs to: first meal-type tag, else first tag. */
export function primaryCategory(recipe: Recipe): string {
    const tags = recipeTags(recipe);
    for (const meal of MEAL_ORDER) {
        if (tags.some(t => t.toLowerCase() === meal.toLowerCase())) return meal;
    }
    return tags[0] || FALLBACK_CATEGORY;
}

/** Groups recipes into chapters, meal types first, remaining categories A-Z. */
export function groupByCategory(recipes: Recipe[], chapterOf: (r: Recipe) => string = primaryCategory): [string, Recipe[]][] {
    const groups = new Map<string, Recipe[]>();
    for (const recipe of recipes) {
        const cat = chapterOf(recipe);
        if (!groups.has(cat)) groups.set(cat, []);
        groups.get(cat)!.push(recipe);
    }

    const mealRank = (cat: string) => {
        const i = MEAL_ORDER.findIndex(m => m.toLowerCase() === cat.toLowerCase());
        return i === -1 ? MEAL_ORDER.length : i;
    };

    return [...groups.entries()]
        .sort(([a], [b]) => {
            if (a === FALLBACK_CATEGORY || a === OTHER_CUISINE) return 1;
            if (b === FALLBACK_CATEGORY || b === OTHER_CUISINE) return -1;
            return mealRank(a) - mealRank(b) || a.localeCompare(b);
        })
        .map(([cat, list]) => [
            cat,
            [...list].sort((a, b) => (a.title || '').localeCompare(b.title || '')),
        ]);
}

/** Headings and fixed text for one export, set by buildPrintDocument. */
let t: Strings = STRINGS.en;
let lang: Lang = 'en';

function ingredientLine(ing: Ingredient): string {
    const qty = displayQuantity(ing, lang);
    const item = ing.item || '';
    // "salt, to taste" rather than "to taste salt".
    if (/^(to taste|to serve|naar smaak|voor erbij|as needed|naar behoefte)$/i.test(qty)) return `<li>${escapeHtml(item)}, ${escapeHtml(qty)}</li>`;
    return `<li>${qty ? `<b>${escapeHtml(qty)}</b> ` : ''}${escapeHtml(item)}</li>`;
}

function ingredientsHtml(recipe: Recipe): string {
    const ingredients = recipe.ingredients || [];
    const grouped = ingredients.reduce((acc, ing) => {
        const group = ing.group || 'Main';
        (acc[group] = acc[group] || []).push(ing);
        return acc;
    }, {} as Record<string, Ingredient[]>);

    const keys = Object.keys(grouped);
    const showHeaders = keys.length > 1 || (keys.length === 1 && keys[0] !== 'Main');

    return keys.map(group => `
        ${showHeaders ? `<h4>${escapeHtml(labelText(group, lang))}</h4>` : ''}
        <ul>${grouped[group].map(ingredientLine).join('')}</ul>
    `).join('');
}

function metaHtml(recipe: Recipe): string {
    const parts: string[] = [];
    if (recipe.prep_time) parts.push(`<span><b>${t.pdfPrep}</b> ${escapeHtml(recipe.prep_time)}</span>`);
    if (recipe.cook_time) parts.push(`<span><b>${t.pdfCook}</b> ${escapeHtml(recipe.cook_time)}</span>`);
    if (recipe.servings) parts.push(`<span><b>${t.pdfServes}</b> ${escapeHtml(recipe.servings)}</span>`);
    return parts.length ? `<div class="meta">${parts.join('')}</div>` : '';
}

function recipeArticle(recipe: Recipe, category?: string, photo?: string, id?: string): string {
    const instructions = recipe.instructions || [];
    return `
    <article class="recipe"${id ? ` id="${id}"` : ''}>
        ${photo ? `<img class="photo" src="${escapeHtml(photo)}" alt="" referrerpolicy="no-referrer">` : ''}
        ${category ? `<div class="kicker">${escapeHtml(chapterName(category))}</div>` : ''}
        <h2>${escapeHtml(recipe.title || t.pdfUntitled)}</h2>
        ${recipe.description ? `<p class="desc">${escapeHtml(recipe.description)}</p>` : ''}
        ${metaHtml(recipe)}
        <div class="split">
            <section>
                <h3>${t.ingredients}</h3>
                ${ingredientsHtml(recipe)}
            </section>
            <section>
                <h3>${t.instructions}</h3>
                <ol>${instructions.map(step => `<li>${escapeHtml(step)}</li>`).join('')}</ol>
            </section>
        </div>
        ${recipe.source_url ? `<div class="source">${t.pdfSource}: <a href="${escapeHtml(recipe.source_url)}">${escapeHtml(sourceName(recipe.source_url))}</a></div>` : ''}
    </article>`;
}

/** "bbcgoodfood.com": on paper nobody types over a whole link. In a PDF it can be tapped. */
function sourceName(url: string): string {
    try {
        return new URL(url).hostname.replace(/^www\./, '');
    } catch {
        return url;
    }
}

/** The app's own picture for a meal chapter, or else a photo of one of its recipes. */
function chapterPhoto(category: string, list: Recipe[], opts: ExportOptions): string | undefined {
    if (!opts.photos) return undefined;
    const meal = category === 'Brunch' ? 'Breakfast' : category;
    if (opts.chapters !== 'cuisine' && (MEALS as readonly string[]).includes(meal)) return `/meals/${meal.toLowerCase()}.webp`;
    const recipe = list.find(x => opts.photos?.has(x));
    return recipe && opts.photos.get(recipe);
}

/** A chapter gets its own opening page from this many recipes. */
const CHAPTER_PAGE_FROM = 3;

function chapterName(category: string): string {
    return category === FALLBACK_CATEGORY ? t.pdfMoreRecipes : labelText(category, lang);
}

const PRINT_CSS = `
    @page { size: A4 portrait; margin: 15mm; @bottom-center { content: counter(page); font: 9pt Georgia, serif; color: #999; } }
    @page :first { @bottom-center { content: none; } }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif;
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
        color: #1c1c1c;
        background: #fff;
        font-size: 10.5pt;
        line-height: 1.5;
    }
    h1, h2 { font-family: Georgia, "Times New Roman", serif; font-weight: 700; }
    a { color: inherit; text-decoration: none; }
    .page-break { break-before: page; page-break-before: always; }

    /* Cover */
    .cover { text-align: center; padding-top: 70mm; }
    .cover h1 { font-size: 34pt; line-height: 1.15; color: #b5401c; }
    .cover .sub { margin-top: 10pt; font-size: 12pt; color: #666; }

    .cover img { display: block; width: 100%; height: 130mm; object-fit: cover; border-radius: 4mm; margin-bottom: 14mm; }
    .cover.with-photo { padding-top: 0; }

    /* Table of contents */
    .toc h3 { break-after: avoid; }
    .toc.long { columns: 2; column-gap: 10mm; }
    .toc.long h2 { column-span: all; }
    .toc h2 { font-size: 20pt; margin-bottom: 12pt; color: #b5401c; }
    .toc h3 { font-size: 13pt; margin: 12pt 0 4pt; border-bottom: 1.5px solid #b5401c; padding-bottom: 2pt; }
    .toc ul { list-style: none; }
    .toc li { padding: 1.5pt 0; font-size: 10pt; }

    /* Chapter openers */
    .chapter { text-align: center; padding-top: 90mm; }
    .chapter.with-photo { padding-top: 0; }
    .chapter img { display: block; width: 100%; height: 150mm; object-fit: cover; border-radius: 4mm; margin-bottom: 14mm; }
    .chapter h2 { font-size: 32pt; color: #b5401c; }
    .chapter .count { margin-top: 6pt; color: #777; font-size: 11pt; }

    /* Recipe */
    .recipe .photo { display: block; width: 100%; height: 72mm; object-fit: cover; border-radius: 3mm; margin-bottom: 6mm; }
    .recipe h2, .recipe h3, .recipe h4 { break-after: avoid; }
    .recipe li { break-inside: avoid; }
    .flow { break-inside: avoid; margin-bottom: 12mm; }
    .flow .photo { height: 42mm; }

    /* Set by fitToPages, with smaller text, on a recipe just too long for one page. */
    .tight .photo { margin-bottom: 4mm; }
    .tight .split li { margin-bottom: 1.5pt; line-height: 1.38; }
    .tight .split ol li { margin-bottom: 3pt; }
    .recipe .kicker { text-transform: uppercase; letter-spacing: 1.5px; font-size: 8.5pt; color: #b5401c; margin-bottom: 4pt; }
    .recipe h2 { font-size: 23pt; line-height: 1.2; margin-bottom: 5pt; }
    .recipe .desc { color: #555; font-style: italic; margin-bottom: 8pt; }
    .recipe .meta { display: flex; gap: 14pt; border-top: 1px solid #ddd; border-bottom: 1px solid #ddd; padding: 5pt 0; margin-bottom: 7pt; font-size: 9.5pt; }
    .recipe .meta b { color: #b5401c; margin-right: 3pt; font-weight: 600; }
    .recipe .split { display: grid; grid-template-columns: 1fr 1.5fr; gap: 8mm; }
    .recipe h3 { font-size: 12pt; border-bottom: 1.5px solid #1c1c1c; padding-bottom: 2pt; margin-bottom: 5pt; }
    .recipe h4 { font-size: 9.5pt; text-transform: uppercase; letter-spacing: 0.5px; color: #b5401c; margin: 6pt 0 2pt; }
    .recipe ul, .recipe ol { padding-left: 13pt; }
    .recipe .split { font-size: 10.5pt; }
    .recipe li { margin-bottom: 2.5pt; font-size: 1em; }
    .recipe li::marker { color: #b5401c; }
    .recipe ol li { margin-bottom: 5pt; }
    .recipe .source { margin-top: 10pt; font-size: 8pt; color: #888; }
`;

/** A5 is half of A4, so everything on it is a size smaller. */
const A5_CSS = `
    @page { size: A5 portrait; margin: 12mm; }
    body { font-size: 9pt; }
    .cover { padding-top: 45mm; }
    .cover h1 { font-size: 25pt; }
    .cover img { height: 90mm; margin-bottom: 9mm; }
    .chapter { padding-top: 60mm; }
    .chapter img { height: 95mm; margin-bottom: 9mm; }
    .chapter h2 { font-size: 24pt; }
    .recipe h2 { font-size: 17pt; }
    .recipe .photo { height: 45mm; margin-bottom: 4mm; }
    .recipe .split { gap: 5mm; }
    .recipe .split { font-size: 8.8pt; }
`;

/** Builds the full standalone HTML document for a set of recipes. */
export function buildPrintDocument(recipes: Recipe[], opts: ExportOptions = {}): string {
    lang = opts.lang ?? getLang();
    t = STRINGS[lang];
    const title = opts.title || (recipes.length === 1 ? recipes[0].title : t.pdfCookbookTitle);
    const parts: string[] = [];

    const wrap = opts.compact ? 'flow' : 'page-break';
    const photo = (recipe: Recipe) => opts.photos?.get(recipe);

    if (opts.cookbook) {
        const byName = opts.chapters === 'none';
        const chapters = byName
            ? groupByCategory(recipes, () => '')
            : groupByCategory(recipes, opts.chapters === 'cuisine' ? cuisineOf : primaryCategory);
        const ids = new Map(chapters.flatMap(([, list]) => list).map((recipe, i) => [recipe, `r${i}`]));
        const date = new Date().toLocaleDateString(lang === 'nl' ? 'nl-NL' : undefined, { year: 'numeric', month: 'long', day: 'numeric' });

        parts.push(`
        <div class="cover${opts.coverPhoto ? ' with-photo' : ''}">
            ${opts.coverPhoto ? `<img src="${escapeHtml(opts.coverPhoto)}" alt="">` : ''}
            <h1>${escapeHtml(title)}</h1>
            ${opts.subtitle ? `<div class="sub">${escapeHtml(opts.subtitle)}</div>` : ''}
            <div class="sub">${escapeHtml(t.recipeCount(recipes.length))} &middot; ${escapeHtml(date)}</div>
        </div>`);

        parts.push(`
        <div class="toc page-break${recipes.length > 35 ? ' long' : ''}">
            <h2>${t.pdfContents}</h2>
            ${chapters.map(([cat, list]) => `
                ${byName ? '' : `<h3>${escapeHtml(chapterName(cat))}</h3>`}
                <ul>${list.map(r => `<li><a href="#${ids.get(r)}">${escapeHtml(r.title || t.pdfUntitled)}</a></li>`).join('')}</ul>
            `).join('')}
        </div>`);

        for (const [cat, list] of chapters) {
            if (!byName && list.length >= CHAPTER_PAGE_FROM) {
                const opener = chapterPhoto(cat, list, opts);
                parts.push(`
                <div class="chapter page-break${opener ? ' with-photo' : ''}">
                    ${opener ? `<img src="${escapeHtml(opener)}" alt="" referrerpolicy="no-referrer">` : ''}
                    <h2>${escapeHtml(chapterName(cat))}</h2>
                    <div class="count">${escapeHtml(t.recipeCount(list.length))}</div>
                </div>`);
            }
            list.forEach((recipe, i) => {
                parts.push(`<div class="${wrap}${i === 0 ? ' page-break' : ''}">${recipeArticle(recipe, cat || undefined, photo(recipe), ids.get(recipe))}</div>`);
            });
        }
    } else {
        recipes.forEach((recipe, i) => {
            const article = recipeArticle(recipe, undefined, photo(recipe));
            parts.push(i === 0 && !opts.compact ? article : `<div class="${wrap}">${article}</div>`);
        });
    }

    return `<!DOCTYPE html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<title>${escapeHtml(title)}</title>
<style>${PRINT_CSS}${opts.paper === 'A5' ? A5_CSS : ''}</style>
</head>
<body>${parts.join('\n')}</body>
</html>`;
}

/** Room for text on a page, in mm: the paper minus its margins. */
const PAGE = { A4: { width: 180, height: 267 }, A5: { width: 124, height: 186 } };

/**
 * Makes a recipe that is just too long fit on one page, with a lower photo and
 * then slightly smaller text, instead of leaving its last step on an empty one.
 * A recipe that is really long keeps its normal size and takes two pages.
 */
export function fitToPages(doc: Document, paper: 'A4' | 'A5' = 'A4'): void {
    const mm = 96 / 25.4;
    // A little spare room, since print engines round differently.
    const room = (PAGE[paper].height - 5) * mm;
    // [height of the photo, size of the text], as a share of normal.
    const steps = [[1, 1], [0.88, 1], [0.76, 1], [0.65, 1], [0.55, 1], [0.55, 0.96], [0.55, 0.92], ...(paper === 'A5' ? [] : [[0.48, 0.88], [0.45, 0.84]])];
    doc.querySelectorAll<HTMLElement>('.recipe').forEach(article => {
        const photo = article.querySelector<HTMLElement>('.photo');
        const text = article.querySelector<HTMLElement>('.split');
        if (!text) return;
        const photoHeight = photo?.getBoundingClientRect().height ?? 0;
        const textSize = parseFloat(doc.defaultView!.getComputedStyle(text).fontSize);
        const set = ([p, s]: number[]) => {
            if (photo) photo.style.height = p === 1 ? '' : `${photoHeight * p}px`;
            text.style.fontSize = s === 1 ? '' : `${textSize * s}px`;
            article.classList.toggle('tight', s < 1);
        };
        const fits = steps.some(step => { set(step); return article.getBoundingClientRect().height <= room; });
        if (!fits) set(steps[0]);
    });
}

/**
 * Renders the printable document into a hidden iframe and opens the print
 * dialog (where every modern browser offers "Save as PDF").
 */
export function exportRecipesToPdf(recipes: Recipe[], opts: ExportOptions = {}): void {
    if (recipes.length === 0) return;

    const iframe = document.createElement('iframe');
    iframe.setAttribute('aria-hidden', 'true');
    Object.assign(iframe.style, {
        position: 'fixed', right: '0', bottom: '0',
        // As wide as the paper, so recipes can be measured; kept out of sight.
        width: `${PAGE[opts.paper ?? 'A4'].width}mm`, height: '1px', border: '0', visibility: 'hidden', pointerEvents: 'none',
    });

    let printed = false;
    iframe.onload = () => {
        // A frame can also report the empty page it starts with as loaded.
        if (printed || !iframe.contentDocument?.querySelector('.recipe')) return;
        printed = true;
        // A beat for layout before the print engine snapshots the document.
        setTimeout(() => {
            try {
                if (iframe.contentDocument) fitToPages(iframe.contentDocument, opts.paper);
                iframe.contentWindow?.focus();
                iframe.contentWindow?.print();
            } catch (e) {
                console.error('Print failed', e);
                iframe.remove();
                return;
            }
            // Safari doesn't reliably fire afterprint on iframes, so keep the
            // frame alive long enough for the dialog, then clean up.
            setTimeout(() => iframe.remove(), 60_000);
        }, 150);
    };

    // Before it is added, so that the empty starting page is skipped.
    iframe.srcdoc = buildPrintDocument(recipes, opts);
    document.body.appendChild(iframe);
}

/** The server hands out at most 300 video covers a minute. */
const COVERS_BEFORE_PACING = 250;
const PACE_MS = 220;

/**
 * Loads the photos before the print window opens; one that does not load in
 * 20 seconds is left out, so a dead link never leaves an empty box in the book.
 */
export async function loadPhotos(
    recipes: Recipe[],
    srcOf: (recipe: Recipe) => string | undefined,
    onProgress: (done: number, total: number) => void,
    signal: AbortSignal,
): Promise<Map<Recipe, string>> {
    const wanted = recipes.flatMap(recipe => { const src = srcOf(recipe); return src ? [{ recipe, src }] : []; });
    const loaded = new Map<Recipe, string>();
    const paced = wanted.length > COVERS_BEFORE_PACING;
    let next = 0;
    let done = 0;
    let slot = Date.now();
    const worker = async () => {
        while (next < wanted.length && !signal.aborted) {
            const { recipe, src } = wanted[next++];
            if (paced && src.startsWith('/api/')) {
                slot = Math.max(Date.now(), slot + PACE_MS);
                await new Promise(resolve => setTimeout(resolve, slot - Date.now()));
            }
            const ok = await new Promise<boolean>(resolve => {
                const img = new Image();
                const timer = setTimeout(() => resolve(false), 20_000);
                img.referrerPolicy = 'no-referrer';
                img.onload = () => { clearTimeout(timer); resolve(img.naturalWidth > 1); };
                img.onerror = () => { clearTimeout(timer); resolve(false); };
                img.src = src;
            });
            if (ok) loaded.set(recipe, src);
            onProgress(++done, wanted.length);
        }
    };
    onProgress(0, wanted.length);
    await Promise.all(Array.from({ length: 8 }, worker));
    return loaded;
}
