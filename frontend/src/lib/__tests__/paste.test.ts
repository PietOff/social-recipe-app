import { describe, expect, it } from 'vitest';
import { clipperBookmark, readClip, readClipList, readExport, readPasted } from '../paste';
import { PICKS } from '../picks';

const REEL = 'https://www.instagram.com/reel/C2mwxDYvQju/?igsh=abc';

describe('readPasted', () => {
  it('tells one link, several links and a recipe apart', () => {
    expect(readPasted(` ${REEL} `)).toEqual({ kind: 'link', url: 'https://www.instagram.com/reel/C2mwxDYvQju/' });
    const many = readPasted(`Mijn lijst:\n${REEL}\nhttps://www.instagram.com/reels/C2mwxDYvQju/\nhttps://www.tiktok.com/@a/video/7535466134028438797`);
    expect(many).toMatchObject({ kind: 'links', items: [{ url: 'https://www.instagram.com/reel/C2mwxDYvQju/' }, { video_id: '7535466134028438797' }] });
    expect(readPasted('Pannenkoeken\n250 g bloem\n500 ml melk\nBron: https://x.nl/a').kind).toBe('text');
    expect(readPasted('Meng alles, bak 3 minuten per kant en eet warm.').kind).toBe('text');
  });
});

describe('readExport', () => {
  it('finds the saved posts in an Instagram export, JSON or HTML', () => {
    const json = JSON.stringify({ saved_saved_media: [
      { title: 'kok_piet', string_map_data: { 'Saved on': { href: 'https://www.instagram.com/reel/AAAAA11/', timestamp: 1 } } },
      { title: 'kok_jan', string_map_data: { 'Saved on': { href: 'https://www.instagram.com/p/BBBBB22/' } } },
      { title: 'profiel', href: 'https://www.instagram.com/kok_piet/' },
    ] }).replace(/\//g, '\\/');
    expect(readExport(json)).toEqual([
      { url: 'https://www.instagram.com/reel/AAAAA11/', title: 'kok_piet', video_id: undefined },
      { url: 'https://www.instagram.com/p/BBBBB22/', title: 'kok_jan', video_id: undefined },
    ]);
    expect(readExport('<a href="https://www.instagram.com/reel/AAAAA11/?a=1&amp;b=2">x</a>')).toHaveLength(1);
    expect(readExport('niets')).toEqual([]);
  });
});

describe('clip', () => {
  it('reads what the bookmark sends and refuses anything else', () => {
    const hash = '#clip=' + encodeURIComponent(JSON.stringify({ t: 'Titel\n100% kaas', u: 'https://www.ah.nl/a', i: 'javascript:x' }));
    expect(readClip(hash)).toEqual({ text: 'Titel\n100% kaas', url: 'https://www.ah.nl/a', image: undefined });
    expect(readClip('#clip=%7Bkapot')).toBeNull();
    expect(readClip('#iets')).toBeNull();
  });

  it('is one line of valid script', () => {
    const code = decodeURIComponent(clipperBookmark('https://app.nl').replace('javascript:', ''));
    expect(() => new Function(code)).not.toThrow();
    expect(code).toContain('https://app.nl/#clip=');
  });
});

describe('readClipList', () => {
  it('reads the links of a page with recipes and nothing else', () => {
    const hash = '#cliplist=' + encodeURIComponent(JSON.stringify({ n: 'Saved', l: [['https://a.nl/recept/x', 'X'], ['javascript:alert(1)', 'Y'], 3] }));
    expect(readClipList(hash)).toMatchObject({ title: 'Saved', items: [{ url: 'https://a.nl/recept/x', title: 'X' }] });
    expect(readClipList('#clip=abc')).toBeNull();
    expect(readClipList('#cliplist=%')).toBeNull();
    expect(readClip(hash)).toBeNull();
  });
});

describe('PICKS', () => {
  it('has every link once', () => {
    const urls = PICKS.flatMap(p => p.items.map(i => i.url));
    expect(new Set(urls).size).toBe(urls.length);
  });
});
