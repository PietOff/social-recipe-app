import { describe, expect, it } from 'vitest';
import { coverFromVideoPage, isTikTokCdn, resolveTikTokCover } from '../tiktokCover';

const CDN = 'https://p16-common-sign.tiktokcdn-us.com';
const page = (detail: unknown) =>
  `<html><script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify({
    __DEFAULT_SCOPE__: { 'webapp.video-detail': detail },
  })}</script></html>`;
const video = (v: unknown) => page({ statusCode: 0, itemInfo: { itemStruct: { video: v } } });

describe('TikTok cover', () => {
  it('prefers the 480 cover and falls back to the full ones', () => {
    expect(coverFromVideoPage(video({ cover: `${CDN}/full`, zoomCover: { 480: `${CDN}/480` } })))
      .toEqual({ status: 'found', url: `${CDN}/480` });
    expect(coverFromVideoPage(video({ cover: '', originCover: `${CDN}/origin` })))
      .toEqual({ status: 'found', url: `${CDN}/origin` });
  });

  it('reads photo posts', () => {
    expect(coverFromVideoPage(page({ statusCode: 0, itemInfo: { itemStruct: {
      video: { cover: '' }, imagePost: { cover: { imageURL: { urlList: [`${CDN}/slide`] } } },
    } } }))).toEqual({ status: 'found', url: `${CDN}/slide` });
  });

  it('tells a removed video from a page it cannot read', () => {
    expect(coverFromVideoPage(page({ statusCode: 10204 }))).toEqual({ status: 'gone' });
    expect(coverFromVideoPage(page({ statusCode: 100000 }))).toEqual({ status: 'unavailable' });
    expect(coverFromVideoPage('<html>Make Your Day</html>')).toEqual({ status: 'unavailable' });
    expect(coverFromVideoPage(video({ cover: 'https://evil.com/x.jpg' }))).toEqual({ status: 'unavailable' });
  });

  it('only accepts TikTok CDN https links', () => {
    expect(isTikTokCdn('https://p16.tiktokcdn.com/x.jpg')).toBe(true);
    expect(isTikTokCdn(`${CDN}/x.jpg`)).toBe(true);
    expect(isTikTokCdn('http://p16.tiktokcdn.com/x.jpg')).toBe(false);
    expect(isTikTokCdn('https://evil.com/tiktokcdn.com.jpg')).toBe(false);
    expect(isTikTokCdn('https://tiktokcdn.com.evil.com/x.jpg')).toBe(false);
  });

  it('is unavailable, not gone, when TikTok refuses', async () => {
    const refuse = (async () => ({ ok: false, status: 429 }) as Response) as unknown as typeof fetch;
    expect(await resolveTikTokCover('123456', refuse)).toEqual({ status: 'unavailable' });
  });
});
