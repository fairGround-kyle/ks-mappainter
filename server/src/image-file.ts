import { imageSize } from 'image-size';
import { HttpError } from './http.ts';

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_SIDE = 16_384;

/** SVG is left out on purpose: it can carry scripts. */
const CONTENT_TYPES: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp',
};

/** Reads the type and size from the bytes themselves; what the client says they are is not used. */
export function inspectImage(bytes: Buffer): { contentType: string; width: number; height: number } {
  let found: ReturnType<typeof imageSize> | undefined;
  try { found = imageSize(bytes); } catch { /* refused below */ }
  const contentType = CONTENT_TYPES[found?.type ?? ''];
  if (!found || !contentType) throw new HttpError(415, 'not_an_image', 'Upload a PNG, JPEG, GIF, WebP or BMP image.');
  const { width, height } = found;
  if (!(width > 0 && height > 0 && width <= MAX_SIDE && height <= MAX_SIDE)) {
    throw new HttpError(422, 'invalid_image_size', `Each side must be 1 to ${MAX_SIDE} pixels.`);
  }
  return { contentType, width, height };
}

/** The app puts file names into its menus as HTML, so only harmless characters are kept. */
export function safeFilename(name: string | null): string {
  return (name ?? '').split(/[\\/]/).pop()!.replace(/[^A-Za-z0-9_.-]+/g, '_').slice(-200) || 'image';
}
