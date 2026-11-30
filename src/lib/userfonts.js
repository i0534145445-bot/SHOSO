/**
 * Fonts the reader adds to the app.
 *
 * They are copied into the user data folder (so they survive updates), listed
 * in the reader's font picker and registered as @font-face rules.
 *
 * Two things used to go wrong here:
 *  - Two files whose names sanitised to the same string shared one family, so
 *    choosing the second one showed the first face. The family now carries a
 *    hash of the file name, so every file is its own family.
 *  - The src was a `shoso-media://` URL, i.e. another origin: Chromium refuses
 *    to load a webfont without CORS, the font silently failed and *every*
 *    choice rendered in the same fallback face. The bytes we already read for
 *    the coverage check are now turned into a `blob:` URL, which is same-origin
 *    and always loads. The media URL stays as a fallback.
 */
import { mediaUrl } from './platform.js';

const STYLE_ID = 'shoso-user-fonts';

/** A CSS-safe family name that cannot collide with the bundled faces. */
export const userFontFamily = (font) => {
  const raw = String(font?.file || font?.label || 'font');
  const base = raw.replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'font';
  let hash = 0;
  for (let i = 0; i < raw.length; i += 1) hash = (hash * 31 + raw.charCodeAt(i)) & 0xfffffff;
  return `SHOSO-${base}-${hash.toString(36)}`;
};

const FONT_MIME = {
  ttf: 'font/ttf', otf: 'font/otf', woff: 'font/woff', woff2: 'font/woff2',
};

const blobUrlFor = new Map(); // file -> blob: URL of the font's own bytes
let lastFonts = [];

export function registerUserFonts(fonts) {
  if (typeof document === 'undefined') return;
  lastFonts = fonts || [];
  let style = document.getElementById(STYLE_ID);
  if (!style) {
    style = document.createElement('style');
    style.id = STYLE_ID;
    document.head.appendChild(style);
  }
  style.textContent = lastFonts
    .map((font) => {
      // Same-origin blob first (it always loads); the media URL stays as the
      // second source so a face still arrives if the bytes were never fetched.
      const sources = [blobUrlFor.get(font.file), mediaUrl(font.path)]
        .filter(Boolean)
        .filter((url, i, all) => all.indexOf(url) === i)
        .map((url) => `url("${url}")`);
      if (!sources.length) return '';
      // No format() keyword: "ttf"/"otf" are invalid there and Chromium then
      // skips the source altogether – which is exactly how a chosen font
      // silently became the fallback face.
      return `@font-face { font-family: "${userFontFamily(font)}"; src: ${sources.join(', ')}; font-display: swap; }`;
    })
    .filter(Boolean)
    .join('\n');
}

/**
 * Register a face from the bytes we already fetched. Same-origin, so no CORS
 * refusal; `registerUserFonts` keeps using it from now on.
 */
export function registerUserFontBlob(font, buffer) {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) return false;
  if (!font?.file || !buffer) return false;
  const ext = String(font.file).split('.').pop().toLowerCase();
  const previous = blobUrlFor.get(font.file);
  try {
    const url = URL.createObjectURL(new Blob([buffer], { type: FONT_MIME[ext] || 'font/ttf' }));
    blobUrlFor.set(font.file, url);
    if (previous) URL.revokeObjectURL(previous);
    registerUserFonts(lastFonts.length ? lastFonts : [font]);
    return true;
  } catch {
    return false;
  }
}

/** Forget a font's bytes (it was deleted). */
export function forgetUserFont(file) {
  const url = blobUrlFor.get(file);
  if (url && typeof URL !== 'undefined' && URL.revokeObjectURL) URL.revokeObjectURL(url);
  blobUrlFor.delete(file);
}
