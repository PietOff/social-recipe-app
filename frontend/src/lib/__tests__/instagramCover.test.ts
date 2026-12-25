import { describe, expect, it } from 'vitest';
import { coverFromEmbed, instagramShortcode, isInstagramCdn } from '../instagramCover';
import { thumbnailSrc } from '../recipes';

const CDN = 'https://scontent-iad3-1.cdninstagram.com/v/a.jpg';

describe('Instagram photo', () => {
  it('reads the shortcode from post and reel links only', () => {
    expect(instagramShortcode('https://www.instagram.com/reel/C2mwxDYvQju/?igsh=x')).toBe('C2mwxDYvQju');
    expect(instagramShortcode('https://instagram.com/kok/p/Ab_c-12/')).toBe('Ab_c-12');
    expect(instagramShortcode('https://www.instagram.com/kok/')).toBeNull();
    expect(instagramShortcode('https://notinstagram.com/p/C2mwxDYvQju/')).toBeNull();
  });

  it('takes the post photo from the embed page', () => {
    expect(coverFromEmbed(`<img class="EmbeddedMediaImage" alt="x" src="${CDN}?a=1&amp;b=2" srcset="y"/>`))
      .toEqual({ status: 'found', url: `${CDN}?a=1&b=2` });
    expect(coverFromEmbed('<img class="EmbeddedMediaImage" src="https://evil.com/a.jpg"/>').status).toBe('unavailable');
    expect(coverFromEmbed('<html>login</html>').status).toBe('unavailable');
    expect(isInstagramCdn('https://cdninstagram.com.evil.com/a.jpg')).toBe(false);
  });

  it('is used for Instagram recipes unless we already have our own copy', () => {
    const source_url = 'https://www.instagram.com/reel/C2mwxDYvQju/';
    expect(thumbnailSrc({ source_url, image_url: CDN })).toBe('/api/thumbnail?instagram=C2mwxDYvQju');
    const own = 'https://firebasestorage.googleapis.com/v0/b/x/o/y';
    expect(thumbnailSrc({ source_url, image_url: own })).toBe(own);
    expect(thumbnailSrc({ source_url: 'https://site.nl/r', image_url: 'https://site.nl/a.jpg' })).toBe('https://site.nl/a.jpg');
  });
});
