import type { Cover } from './tiktokCover';

/**
 * The photo of an Instagram post, from its shortcode. Instagram's own image
 * links expire after a while, so an old recipe needs a new one. The post page
 * wants a login; the embed page, meant for other websites, does not.
 */

export const INSTAGRAM_ID_RE = /^[A-Za-z0-9_-]{5,60}$/;

/** "https://www.instagram.com/reel/ABC123/?igsh=x" -> "ABC123" */
export function instagramShortcode(url?: string | null): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (!/(^|\.)instagram\.com$/.test(u.hostname.toLowerCase())) return null;
    const code = u.pathname.match(/\/(?:reel|reels|p|tv)\/([^/]+)/)?.[1];
    return code && INSTAGRAM_ID_RE.test(code) ? code : null;
  } catch {
    return null;
  }
}

export function isInstagramCdn(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && /(^|\.)(cdninstagram\.com|fbcdn\.net)$/.test(u.hostname);
  } catch {
    return false;
  }
}

export function coverFromEmbed(page: string): Cover {
  const tag = page.match(/<img[^>]*class="[^"]*EmbeddedMediaImage[^"]*"[^>]*>/)?.[0];
  const src = tag?.match(/\ssrc="([^"]+)"/)?.[1].replace(/&amp;/g, '&');
  if (isInstagramCdn(src)) return { status: 'found', url: src };
  return { status: /EmbedIsBroken|EmbedBrokenMedia/.test(page) ? 'gone' : 'unavailable' };
}

export async function resolveInstagramCover(shortcode: string, fetcher: typeof fetch = fetch): Promise<Cover> {
  try {
    const res = await fetcher(`https://www.instagram.com/p/${shortcode}/embed/captioned/`, {
      headers: {
        // Kept this short on purpose. With a full browser name Instagram also
        // expects a browser's Sec-Fetch headers, which fetch() sets itself, and
        // answers with an empty app page instead of the embed.
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/124.0.0.0',
        'Accept-Language': 'en',
      },
      signal: AbortSignal.timeout(9000),
      cache: 'no-store',
    });
    if (res.ok) return coverFromEmbed(await res.text());
  } catch {
    // refused or too slow
  }
  return { status: 'unavailable' };
}
