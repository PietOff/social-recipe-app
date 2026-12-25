import { unstable_cache } from 'next/cache';
import { NextResponse } from 'next/server';
import { INSTAGRAM_ID_RE, isInstagramCdn, resolveInstagramCover } from '../../../lib/instagramCover';
import { Cover, isTikTokCdn, resolveTikTokCover, TIKTOK_ID_RE, YOUTUBE_ID_RE } from '../../../lib/tiktokCover';

// Takes precedence over the /api/* rewrite to the backend: TikTok refuses
// Render's addresses, and answering here also spares a sleeping backend.

export const maxDuration = 30;

const MAX_BYTES = 1_200_000; // base64 of this stays under the cache's 2 MB per entry

class NoPhoto extends Error {
  constructor(readonly gone: boolean) { super(gone ? 'gone' : 'unavailable'); }
}

/**
 * The image itself, kept for good: the cache survives new releases, while
 * TikTok's and Instagram's own links expire. A failure throws, so it is
 * never stored.
 */
async function download(cover: Cover, isCdn: (url: unknown) => url is string): Promise<{ type: string; data: string }> {
  if (cover.status !== 'found') throw new NoPhoto(cover.status === 'gone');
  const res = await fetch(cover.url, { signal: AbortSignal.timeout(9000), cache: 'no-store' });
  const type = (res.headers.get('content-type') || '').split(';')[0];
  if (!res.ok || !isCdn(res.url) || !/^image\/(jpeg|png|webp|avif)$/.test(type)) throw new NoPhoto(false);
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length === 0 || bytes.length > MAX_BYTES) throw new NoPhoto(false);
  return { type, data: bytes.toString('base64') };
}

const tiktokPhoto = unstable_cache(
  async (videoId: string) => download(await resolveTikTokCover(videoId), isTikTokCdn),
  ['tiktok-photo-v1'],
  { revalidate: false },
);
const instagramPhoto = unstable_cache(
  async (shortcode: string) => download(await resolveInstagramCover(shortcode), isInstagramCdn),
  ['instagram-photo-v1'],
  { revalidate: false },
);

async function serve(id: string, photo: (id: string) => Promise<{ type: string; data: string }>) {
  try {
    const { type, data } = await photo(id);
    return new NextResponse(Buffer.from(data, 'base64'), {
      headers: {
        'Content-Type': type,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'public, max-age=31536000, s-maxage=31536000, immutable',
      },
    });
  } catch (e) {
    const gone = e instanceof NoPhoto && e.gone;
    if (!(e instanceof NoPhoto)) console.error('Thumbnail failed', id, e);
    return NextResponse.json(
      { detail: gone ? 'This video no longer exists.' : 'No photo right now.' },
      { status: gone ? 404 : 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const shortcode = params.get('instagram') || '';
  if (INSTAGRAM_ID_RE.test(shortcode)) return serve(shortcode, instagramPhoto);
  const videoId = params.get('video_id') || '';
  if (TIKTOK_ID_RE.test(videoId)) return serve(videoId, tiktokPhoto);
  if (YOUTUBE_ID_RE.test(videoId)) {
    return new NextResponse(null, {
      status: 302,
      headers: {
        Location: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        'Cache-Control': 'public, max-age=86400, s-maxage=86400',
      },
    });
  }
  return NextResponse.json({ detail: 'Invalid video id.' }, { status: 400 });
}
