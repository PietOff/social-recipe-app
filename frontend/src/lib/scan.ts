/** Photos of paper recipes, made small enough to send. */

export const MAX_SCAN_PAGES = 4;
/** Long side in pixels: handwriting stays readable, and four pages fit in one request. */
const LONG_SIDE = 1800;
/** All pages together, as base64 characters; the host refuses requests over 4.5 MB. */
const MAX_TOTAL = 4_000_000;

export function fitWithin(width: number, height: number, longSide: number): { width: number; height: number } {
  const scale = Math.min(1, longSide / Math.max(width, height));
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

async function load(file: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode(); // follows the photo's own rotation when drawn
    return image;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** A photo as base64 JPEG without the "data:" prefix. Throws when it is not a photo. */
export async function toPage(file: Blob, pages: number): Promise<string> {
  const image = await load(file);
  const canvas = document.createElement('canvas');
  for (const [side, quality] of [[LONG_SIDE, 0.85], [LONG_SIDE, 0.7], [1400, 0.7], [1100, 0.6]]) {
    const size = fitWithin(image.naturalWidth, image.naturalHeight, side);
    canvas.width = size.width;
    canvas.height = size.height;
    const paper = canvas.getContext('2d')!;
    paper.fillStyle = '#fff';
    paper.fillRect(0, 0, size.width, size.height);
    paper.drawImage(image, 0, 0, size.width, size.height);
    const data = canvas.toDataURL('image/jpeg', quality).split(',')[1];
    if (data.length <= MAX_TOTAL / pages) return data;
  }
  throw new Error('too large');
}
