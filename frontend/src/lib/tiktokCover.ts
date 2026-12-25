/**
 * The cover image of a TikTok video, from its id.
 *
 * TikTok keeps moving this. oEmbed lost its thumbnail_url in October 2026 and
 * the embed page lost its covers in December, so the cover now comes from the
 * data in the normal video page, which works without the author's name. The
 * thumbnail route keeps the image itself, so a next change on TikTok's side
 * only affects videos nobody has opened yet.
 */

export const TIKTOK_ID_RE = /^\d{5,32}$/;
export const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/;

const STATE_RE = /<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/;

/** Only images on TikTok's own CDN are fetched. */
export function isTikTokCdn(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && /(^|\.)tiktokcdn(-[a-z]+)?\.com$/.test(u.hostname);
  } catch {
    return false;
  }
}

/**
 * - found: the cover
 * - gone: TikTok answered that this video does not exist (any more)
 * - unavailable: refused or unreadable; worth trying again later
 */
export type Cover = { status: 'found'; url: string } | { status: 'gone' } | { status: 'unavailable' };

interface Detail {
  statusCode?: number;
  itemInfo?: { itemStruct?: {
    video?: { cover?: string; originCover?: string; zoomCover?: Record<string, string> };
    imagePost?: { cover?: { imageURL?: { urlList?: string[] } } };
  } };
}

/** "Item doesn't exist", removed, private or not visible. */
const GONE = new Set([10204, 10215, 10216, 10217, 10222]);

export function coverFromVideoPage(page: string): Cover {
  const m = STATE_RE.exec(page || '');
  if (!m) return { status: 'unavailable' };
  let detail: Detail | undefined;
  try {
    detail = JSON.parse(m[1])?.__DEFAULT_SCOPE__?.['webapp.video-detail'];
  } catch {
    return { status: 'unavailable' };
  }
  const item = detail?.itemInfo?.itemStruct;
  // 480 wide is sharp on a phone at a fraction of the full size.
  const url = [
    item?.video?.zoomCover?.['480'],
    item?.video?.cover,
    item?.video?.originCover,
    ...(item?.imagePost?.cover?.imageURL?.urlList ?? []),
  ].find(isTikTokCdn);
  if (url) return { status: 'found', url };
  return { status: detail?.statusCode !== undefined && GONE.has(detail.statusCode) ? 'gone' : 'unavailable' };
}

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';

export async function resolveTikTokCover(videoId: string, fetcher: typeof fetch = fetch): Promise<Cover> {
  try {
    const res = await fetcher(`https://www.tiktok.com/@_/video/${videoId}`, {
      headers: { 'User-Agent': BROWSER_UA, 'Accept-Language': 'en' },
      signal: AbortSignal.timeout(9000),
      cache: 'no-store',
    });
    if (res.ok) return coverFromVideoPage(await res.text());
  } catch {
    // refused or too slow
  }
  return { status: 'unavailable' };
}
