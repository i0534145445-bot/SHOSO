import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';

// The renderer only ever calls platform.openExternal; the desktop shell is what
// actually launches the browser, so that call is what the test watches.
vi.mock('../src/lib/platform.js', () => ({ openExternal: vi.fn(async () => true) }));

import { handleContentLink } from '../src/lib/links.js';
import { openExternal } from '../src/lib/platform.js';

/**
 * Clicking a link inside a book used to navigate the Electron window away from
 * the app – the interface vanished and nothing brought it back. The renderer now
 * swallows those clicks, and the main process refuses the navigation as well.
 */

const clickOn = (html) => {
  const host = document.createElement('div');
  host.innerHTML = html;
  document.body.appendChild(host);
  const anchor = host.querySelector('a');
  let prevented = false;
  const event = {
    target: anchor,
    preventDefault: () => { prevented = true; },
    stopPropagation: () => {},
  };
  const handled = handleContentLink(event);
  host.remove();
  return { handled, prevented, anchor };
};

describe('links inside a book', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('opens a web link in the system browser instead of navigating the app', async () => {
    openExternal.mockClear();
    const { handled, prevented } = clickOn('<a href="https://example.com/article">קישור</a>');
    expect(handled).toBe(true);
    expect(prevented).toBe(true);
    expect(openExternal).toHaveBeenCalledWith('https://example.com/article');
  });

  it('handles mailto the same way', async () => {
    openExternal.mockClear();
    clickOn('<a href="mailto:reader@example.com">כתבו לי</a>');
    expect(openExternal).toHaveBeenCalledWith('mailto:reader@example.com');
  });

  it('scrolls an in-page footnote into view', () => {
    const host = document.createElement('div');
    host.className = 'book-scroll';
    host.innerHTML = '<a href="#fn1">הערה</a><p id="fn1">הערת שוליים</p>';
    document.body.appendChild(host);
    const anchor = host.querySelector('a');
    let prevented = false;
    expect(handleContentLink({
      target: anchor,
      preventDefault: () => { prevented = true; },
      stopPropagation: () => {},
    })).toBe(true);
    expect(prevented).toBe(true);
    expect(host.querySelector('#fn1').__scrolledIntoView).toBeTruthy();
  });

  it('ignores a local file link (the chapter is already open)', () => {
    const { handled, prevented } = clickOn('<a href="../text/ch2.xhtml">פרק 2</a>');
    expect(handled).toBe(true);
    expect(prevented).toBe(true);
  });

  it('leaves ordinary text clicks alone', () => {
    const p = document.createElement('p');
    p.textContent = 'טקסט';
    expect(handleContentLink({ target: p, preventDefault: () => {}, stopPropagation: () => {} })).toBe(false);
  });
});

describe('the app cannot be navigated away from itself', () => {
  it('the main process refuses navigation and only opens web links outside', () => {
    const src = readFileSync(process.cwd() + '/electron/main.cjs', 'utf8');
    expect(src).toContain("webContents.on('will-navigate'");
    expect(src).toContain('event.preventDefault()');
    expect(src).toContain('setWindowOpenHandler');
    expect(src).toMatch(/action: 'deny'/);
  });

  it('the reader sends every content click through the link guard', () => {
    const src = readFileSync(process.cwd() + '/src/components/Reader.jsx', 'utf8');
    expect(src).toContain("import { handleContentLink } from '../lib/links.js'");
    expect(src).toContain('if (handleContentLink(e)) return;');
  });
});
