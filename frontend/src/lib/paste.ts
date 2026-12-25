import type { CollectionVideo } from '../hooks/useCollectionImport';
import { instagramShortcode } from './instagramCover';
import { isPlatformUrl, videoIdFromUrl } from './recipes';

/**
 * What was pasted: one link, a list of links, or the text of a recipe.
 * A recipe may mention a link or two; a list of links is hardly anything else.
 */
export type Pasted =
  | { kind: 'link'; url: string }
  | { kind: 'links'; items: CollectionVideo[] }
  | { kind: 'text'; text: string };

const LINKS_RE = /https?:\/\/[^\s<>"'\\]+/gi;

/** One spelling per post, the same as the backend stores it, so what is
 *  already in the cookbook is recognised. */
function canonical(url: string): string {
  const code = instagramShortcode(url);
  if (code) return `https://www.instagram.com/${/\/reels?\//.test(url) ? 'reel' : /\/tv\//.test(url) ? 'tv' : 'p'}/${code}/`;
  return url;
}

function toItem(url: string, title?: string): CollectionVideo {
  const clean = canonical(url);
  return { url: clean, title, video_id: videoIdFromUrl(clean) ?? undefined };
}

function unique(items: CollectionVideo[]): CollectionVideo[] {
  const seen = new Map<string, CollectionVideo>();
  for (const item of items) {
    const key = item.video_id ?? item.url;
    const known = seen.get(key);
    if (!known || (!known.title && item.title)) seen.set(key, item);
  }
  return [...seen.values()];
}

export function linksIn(text: string): string[] {
  return (text.match(LINKS_RE) ?? []).map(l => l.replace(/[).,!?;:]+$/, ''));
}

export function readPasted(text: string): Pasted {
  const trimmed = text.trim();
  const links = linksIn(trimmed);
  const rest = trimmed.replace(LINKS_RE, ' ').replace(/\s+/g, ' ').trim();
  if (links.length > 0 && rest.length < 60 * links.length && !/\d+\s?(?:g|gr|gram|ml|el|tl|tbsp|tsp|cups?|oz)\b/i.test(rest)) {
    const items = unique(links.map(l => toItem(l)));
    return items.length === 1 ? { kind: 'link', url: items[0].url } : { kind: 'links', items };
  }
  return { kind: 'text', text: trimmed };
}

/** A single post or video, not a profile, a sound or a help page. */
function isPost(url: string): boolean {
  return isPlatformUrl(url) && (!!instagramShortcode(url) || !!videoIdFromUrl(url));
}

/**
 * The saved posts in a data export from Instagram or TikTok (JSON or HTML), or
 * any text file with links. The layout of those exports changes, so this only
 * relies on the links; a title next to a link is used when there is one.
 */
export function readExport(content: string): CollectionVideo[] {
  const found: CollectionVideo[] = [];
  const walk = (node: unknown, title?: string): void => {
    if (typeof node === 'string') {
      for (const link of linksIn(node)) if (isPost(link)) found.push(toItem(link, title));
    } else if (Array.isArray(node)) {
      node.forEach(n => walk(n, title));
    } else if (node && typeof node === 'object') {
      const own = (node as { title?: unknown }).title;
      const label = typeof own === 'string' && own.trim() ? own.trim() : title;
      Object.values(node).forEach(n => walk(n, label));
    }
  };
  try {
    walk(JSON.parse(content));
  } catch {
    walk(content.replace(/&amp;/g, '&'));
  }
  return unique(found);
}

// --- Saving from a page you are looking at ---------------------------------

/**
 * A bookmark for sites that refuse our server, such as ah.nl. It runs in the
 * reader's own browser on the page they opened, takes the recipe from it (or
 * the selected text) and opens the app with that. The recipe travels after the
 * "#", which browsers never send to a server.
 *
 * On a page without a recipe of its own but with links to several, such as a
 * collection or the reader's saved recipes, it hands over those links instead.
 */
export function clipperBookmark(origin: string): string {
  const code = `(function(){var r=null,w=function(n){if(!n||typeof n!='object')return;if(Array.isArray(n)){n.forEach(w);return}`
    + `if([].concat(n['@type']).join().indexOf('Recipe')>-1&&n.recipeIngredient&&!r)r=n;`
    + `w(n['@graph']);w(n.mainEntity)};`
    + `document.querySelectorAll('script[type="application/ld+json"]').forEach(function(s){try{w(JSON.parse(s.textContent))}catch(e){}});`
    + `var s=String(getSelection()),t,i='';`
    + `if(!r&&s.length<=80){var l=[],k={};document.querySelectorAll('a[href]').forEach(function(a){`
    + `if(a.host!=location.host||k[a.pathname]||l.length>99||!/\\/(recipes?|recept(en)?)\\/[^\\/]*[a-z]/i.test(a.pathname)||/\\/(collections?|category|categories|search|zoeken)(\\/|$)/i.test(a.pathname))return;`
    + `var n=(a.innerText||a.title||'').trim().split('\\n')[0];if(n.length<4)return;k[a.pathname]=1;l.push([a.origin+a.pathname,n.slice(0,90)])});`
    + `if(l.length>2){location.href='${origin}/#cliplist='+encodeURIComponent(JSON.stringify({n:document.title.slice(0,90),l:l}));return}}`
    + `if(s.length>80)t=s;else if(r)t=JSON.stringify({name:r.name,yield:r.recipeYield,prepTime:r.prepTime,cookTime:r.cookTime,totalTime:r.totalTime,ingredients:r.recipeIngredient,instructions:r.recipeInstructions});`
    + `else t=(document.querySelector('article')||document.querySelector('main')||document.body).innerText;`
    + `var m=r&&[].concat(r.image)[0];i=(m&&(m.url||m))||(document.querySelector('meta[property="og:image"]')||{}).content||'';`
    + `location.href='${origin}/#clip='+encodeURIComponent(JSON.stringify({t:document.title+'\\n'+t.slice(0,14000),u:location.href.split('#')[0],i:String(i)}))})()`;
  return `javascript:${encodeURIComponent(code)}`;
}

export interface Clip {
  text: string;
  url?: string;
  image?: string;
}

export function readClip(hash: string): Clip | null {
  if (!hash.startsWith('#clip=')) return null;
  try {
    const { t, u, i } = JSON.parse(decodeURIComponent(hash.slice('#clip='.length)));
    if (typeof t !== 'string' || !t.trim()) return null;
    const web = (v: unknown) => (typeof v === 'string' && /^https?:\/\//.test(v) ? v : undefined);
    return { text: t, url: web(u), image: web(i) };
  } catch {
    return null;
  }
}

/** The links the bookmark found on a page that lists recipes. */
export function readClipList(hash: string): { title: string; items: CollectionVideo[] } | null {
  if (!hash.startsWith('#cliplist=')) return null;
  try {
    const { n, l } = JSON.parse(decodeURIComponent(hash.slice('#cliplist='.length)));
    if (!Array.isArray(l)) return null;
    const items = unique(l.slice(0, 100)
      .filter((x): x is [string, string] => Array.isArray(x) && typeof x[0] === 'string' && /^https?:\/\//.test(x[0]))
      .map(([url, title]) => toItem(url, typeof title === 'string' ? title : undefined)));
    return items.length ? { title: typeof n === 'string' ? n : '', items } : null;
  } catch {
    return null;
  }
}

// --- Browsing popular sites ------------------------------------------------

export const RECIPE_SITES: Array<{ name: string; search: (q: string) => string }> = [
  { name: 'Good Food', search: q => `https://www.bbcgoodfood.com/search?q=${q}` },
  { name: 'Allerhande', search: q => `https://www.ah.nl/allerhande/recepten-zoeken?query=${q}` },
  { name: 'Leuke Recepten', search: q => `https://www.leukerecepten.nl/?s=${q}` },
  { name: 'RecipeTin Eats', search: q => `https://www.recipetineats.com/?s=${q}` },
  { name: '24Kitchen', search: q => `https://www.24kitchen.nl/zoeken?q=${q}` },
  { name: 'Jumbo', search: q => `https://www.jumbo.com/recepten/zoeken?searchTerms=${q}` },
  { name: 'Uit Paulines Keuken', search: q => `https://uitpaulineskeuken.nl/?s=${q}` },
];
