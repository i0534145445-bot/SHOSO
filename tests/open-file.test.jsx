import { describe, it, expect, beforeAll } from 'vitest';

/**
 * Double-clicking a book in Explorer must open *that* book and put it in the
 * library. It used to be imported silently, so the window kept showing the
 * previous book and the new one was only findable by searching the gallery.
 *
 * The platform bridge is read when the store module loads, so this file sets up
 * a fake desktop bridge first and imports the store dynamically.
 */

const book = (name) => ({
  id: 'opened-1',
  path: `/books/${name}.epub`,
  dir: '/books',
  fileName: `${name}.epub`,
  title: 'הספר החדש',
  author: 'מחבר',
  language: 'he',
  format: 'EPUB',
  ext: '.epub',
  size: 2048,
  mtime: 1700000000000,
  cover: null,
  pageCount: 0,
  chapters: 4,
  wordCount: 2000,
  addedAt: 1700000000000,
});

let store;
let listener = null;

beforeAll(async () => {
  window.shoso = {
    isElectron: true,
    info: async () => ({ desktop: true, platform: 'win32', version: '1.9.4', userData: 'C:/SHOSO' }),
    loadState: async () => ({ view: 'reader', currentBookId: 'old-book', theme: 'dark' }),
    loadLibrary: async () => ({ books: [], savedAt: Date.now() }),
    saveState: async () => true,
    saveLibrary: async () => true,
    scan: async () => ({ books: [book('chosen')], folders: [] }),
    onLibraryChanged: () => () => {},
    onOpenFiles: (cb) => { listener = cb; return () => {}; },
    openFilesAtLaunch: async () => ['/books/chosen.epub'],
    onScanProgress: () => () => {},
    mediaUrl: (path) => `shoso-media://local/?p=${encodeURIComponent(path)}`,
  };
  store = await import('../src/lib/store.js');
  await store.bootstrap();
});

describe('opening a book from Explorer', () => {
  it('opens the file the app was launched with, not the previous book', () => {
    // the saved state said "keep reading old-book" – the picked file wins
    expect(store.getState().currentBookId).toBe('opened-1');
    expect(store.getState().view).toBe('reader');
    expect(store.getState().returnView).toBe('books');
    expect(store.getState().books.some((b) => b.path === '/books/chosen.epub')).toBe(true);
  });

  it('adds a file to the library and opens it', async () => {
    await store.openPaths(['/books/chosen.epub']);
    const state = store.getState();
    expect(state.books.some((b) => b.path === '/books/chosen.epub')).toBe(true);
    expect(state.currentBookId).toBe('opened-1');
    expect(state.view).toBe('reader');
    expect(state.returnView).toBe('books');
  });

  it('opens a file handed over while the app is already running', async () => {
    store.setView('books');
    listener(['/books/chosen.epub']);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(store.getState().currentBookId).toBe('opened-1');
  });
});
