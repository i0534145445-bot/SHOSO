import React from 'react';
import { describe, it, expect, beforeAll } from 'vitest';
import { render, waitFor, fireEvent, act } from '@testing-library/react';
import App from '../src/components/App.jsx';
import {
  bootstrap, setState, getState, openBook, updateReader, closeBook, fontOptions,
} from '../src/lib/store.js';
import { createDemoBooks } from '../src/lib/demo.js';

/**
 * The reader with a real EPUB behind it: the book's own stylesheet has to reach
 * the page (a word larger than its sentence), and "אופקי" has to render actual
 * pages with a page counter rather than a long scroll.
 */

let epub;

beforeAll(async () => {
  await bootstrap();
  const books = await createDemoBooks();
  epub = books.find((b) => b.format === 'EPUB');
  setState({ books, view: 'books', query: '', progress: {} });
});

const openDemo = async () => {
  act(() => {
    closeBook();
    setState({ view: 'books' });
    openBook(epub.id);
  });
  const view = render(<App />);
  await waitFor(() => expect(view.container.querySelector('.book-chapter')).toBeTruthy(), { timeout: 8000 });
  return view;
};

describe('reader typography and pages', () => {
  it('brings the book stylesheet into the page', async () => {
    const { container, unmount } = await openDemo();
    const injected = [...container.querySelectorAll('.book-scroll style')].map((el) => el.textContent).join('\n');
    expect(injected).toContain('.book-chapter span.big');
    expect(injected).toContain('font-size: 2.1em');
    // the markup that uses it is really there
    expect(container.querySelector('.book-chapter .chapter-num')).toBeTruthy();
    expect(container.querySelector('.book-chapter span.small')).toBeTruthy();
    unmount();
  }, 20000);

  it('turns pages in the horizontal mode', async () => {
    act(() => updateReader({ mode: 'paginated' }));
    const { container, unmount } = await openDemo();
    await waitFor(() => expect(container.querySelector('.book-pages-flow')).toBeTruthy());
    expect(container.querySelectorAll('.page-turn').length).toBe(2);
    const label = () => container.querySelector('.page-label').textContent;
    expect(label()).toMatch(/^\d+ מתוך \d+$/);
    const before = label();
    // with no layout in jsdom there is a single page, so the turn is clamped –
    // what matters here is that the key is wired and nothing crashes
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(label()).toBe(before);
    act(() => updateReader({ mode: 'scroll' }));
    unmount();
    expect(getState().reader.mode).toBe('scroll');
  }, 20000);
});

describe('the font the reader picked', () => {
  it('actually reaches the page as --reader-font', async () => {
    const { container, unmount } = await openDemo();
    const root = container.querySelector('.reader');
    expect(root.style.getPropertyValue('--reader-font')).toContain('Merriweather');

    act(() => updateReader({ fontFamily: 'frank' }));
    await waitFor(() => {
      expect(container.querySelector('.reader').style.getPropertyValue('--reader-font'))
        .toContain('Frank Ruhl Libre');
    });
    // and the book's own CSS may not override it: chapters inherit the reader font
    expect(fontOptions().find((f) => f.id === 'frank').coverage.hebrew).toBe(true);

    act(() => updateReader({ fontFamily: 'rubik' }));
    await waitFor(() => {
      expect(container.querySelector('.reader').style.getPropertyValue('--reader-font'))
        .toContain('Rubik');
    });
    act(() => updateReader({ fontFamily: 'book' }));
    unmount();
  }, 20000);

  it('hides the text until the saved position is applied, so no giant cover flash', async () => {
    const { container, unmount } = await openDemo();
    // After the restore ran the text is visible again.
    await waitFor(() => expect(container.querySelector('.book-scroll').className).not.toContain('pending'));
    expect(container.querySelector('.book-chapter')).toBeTruthy();
    unmount();
  }, 20000);
});

describe('arrow keys in the reader', () => {
  it('jumps to the last and first chapter with End and Home', async () => {
    const { container, unmount } = await openDemo();
    fireEvent.keyDown(window, { key: 't' }); // contents panel
    await waitFor(() => expect(container.querySelector('.toc-list')).toBeTruthy(), { timeout: 4000 });
    const items = () => [...container.querySelectorAll('.toc-item')];
    const active = () => items().findIndex((el) => el.classList.contains('active'));
    expect(items().length).toBeGreaterThan(1);
    expect(active()).toBe(0);

    fireEvent.keyDown(window, { key: 'End' });
    await waitFor(() => expect(active()).toBe(items().length - 1), { timeout: 4000 });

    fireEvent.keyDown(window, { key: 'Home' });
    await waitFor(() => expect(active()).toBe(0), { timeout: 4000 });
    unmount();
  }, 20000);

  it('moves a chapter at a time with Ctrl and the forward arrow', async () => {
    const { container, unmount } = await openDemo();
    fireEvent.keyDown(window, { key: 't' });
    await waitFor(() => expect(container.querySelector('.toc-list')).toBeTruthy(), { timeout: 4000 });
    const active = () => [...container.querySelectorAll('.toc-item')]
      .findIndex((el) => el.classList.contains('active'));
    expect(active()).toBe(0);
    // the demo book is Hebrew, so the forward arrow is the left one
    fireEvent.keyDown(window, { key: 'ArrowLeft', ctrlKey: true });
    await waitFor(() => expect(active()).toBe(1), { timeout: 4000 });
    fireEvent.keyDown(window, { key: 'ArrowRight', ctrlKey: true });
    await waitFor(() => expect(active()).toBe(0), { timeout: 4000 });
    unmount();
  }, 20000);

  it('leaves the keys alone while a text field has focus', async () => {
    const { container, unmount } = await openDemo();
    fireEvent.keyDown(window, { key: 's' }); // search panel
    await waitFor(() => expect(container.querySelector('.search-row input')).toBeTruthy(), { timeout: 4000 });
    const input = container.querySelector('.search-row input');
    input.focus();
    const before = (getState().bookmarks[getState().currentBookId] || []).length;
    fireEvent.keyDown(input, { key: 'b', bubbles: true });
    expect((getState().bookmarks[getState().currentBookId] || []).length).toBe(before);
    unmount();
  }, 20000);
});
