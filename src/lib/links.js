import { openExternal } from './platform.js';

/**
 * Links inside a book.
 *
 * A book is HTML, so it can hold links: a footnote anchor, a publisher's site,
 * a mailto. Clicking one used to hand the click to Chromium, which navigated
 * the window itself — the whole interface disappeared and there was no way
 * back, exactly like a freeze. Every content click goes through here instead:
 * web links open in the system browser, in-page anchors scroll inside the
 * chapter, and local file links are ignored (the chapter is already on screen).
 *
 * Returns true when the click belonged to a link and was handled.
 */
export function handleContentLink(event) {
  const target = event && event.target;
  const anchor = target && target.closest ? target.closest('a[href]') : null;
  if (!anchor) return false;

  const href = String(anchor.getAttribute('href') || '').trim();
  event.preventDefault();
  event.stopPropagation();

  if (/^(https?:|mailto:)/i.test(href)) {
    Promise.resolve(openExternal(href)).catch(() => {});
    return true;
  }

  if (href.startsWith('#')) {
    const id = decodeURIComponent(href.slice(1));
    if (!id) return true;
    const scroller = anchor.closest('.book-scroll') || document;
    let node = null;
    try {
      node = scroller.querySelector(`[id="${id.replace(/"/g, '\\"')}"]`);
    } catch {
      node = null;
    }
    if (node && node.scrollIntoView) node.scrollIntoView({ block: 'center', behavior: 'smooth' });
    return true;
  }

  // file:// or a relative path to another chapter: nothing to navigate to.
  return true;
}
