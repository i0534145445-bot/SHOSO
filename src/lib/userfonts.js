/**
 * Fonts the reader adds to the app.
 *
 * They are copied into the user data folder (so they survive updates), listed
 * in the reader's font picker and registered once as @font-face rules. The
 * desktop build exposes the folder through the media protocol; in the browser
 * there is nothing to add, so this module is a no-op.
 */
import { mediaUrl } from './platform.js';

const STYLE_ID = 'shoso-user-fonts';

/** A CSS-safe family name that cannot collide with the bundled faces. */
export const userFontFamily = (font) => {
  const base = String(font?.file || font?.label || 'font').replace(/[^a-zA-Z0-9]+/g, '-');
  return `SHOSO-${base}`;
};

export function registerUserFonts(fonts) {
  if (typeof document === 'undefined') return;
  let style = document.getElementById(STYLE_ID);
  if (!style) {
    style = document.createElement('style');
    style.id = STYLE_ID;
    document.head.appendChild(style);
  }
  style.textContent = (fonts || [])
    .map((font) => {
      const url = mediaUrl(font.path);
      return `@font-face { font-family: "${userFontFamily(font)}"; src: url("${url}"); font-display: swap; }`;
    })
    .join('\n');
}
