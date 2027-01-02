import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(process.cwd() + '/tests/');

/**
 * Scanning used to be able to run over itself: every folder notification started
 * a fresh walk of the disk, and each walk re-read every file and rebuilt the
 * library. A folder with thousands of books therefore brought the window to its
 * knees, and an overlapping folder (a parent and a child, or the same folder
 * twice with different capitalisation) added a second copy of every book.
 */

describe('folders are walked once each', () => {
  const { uniqueFolders } = require(process.cwd() + '/electron/folders.cjs');

  it('drops the same folder written twice with different case or slashes', () => {
    expect(uniqueFolders(['D:\\Books', 'd:/books', 'D:/BOOKS/'])).toEqual(['D:\\Books']);
  });

  it('keeps a child folder out when its parent is already being walked', () => {
    expect(uniqueFolders(['D:/Books', 'D:/Books/Hebrew', 'D:/Music'])).toEqual(['D:/Books', 'D:/Music']);
  });

  it('keeps sibling folders, which hold different books', () => {
    expect(uniqueFolders(['D:/Books/A', 'D:/Books/B'])).toEqual(['D:/Books/A', 'D:/Books/B']);
  });
});

describe('reconciliation', () => {
  it('never puts the same file in the library twice', async () => {
    const { reconcileBooks } = await import('../src/lib/store.js');
    const book = (id, path) => ({ id, path, title: id, format: 'EPUB' });

    const result = reconcileBooks({
      books: [],
      scanned: [book('a', 'D:/Books/a.epub'), book('a', 'D:/Books/a.epub'), book('b', 'D:/Books/b.epub')],
      folders: ['D:/Books'],
    });

    expect(result.books.map((b) => b.id)).toEqual(['a', 'b']);
    expect(result.added).toBe(2);
  });

  it('heals a library that already holds a book twice', async () => {
    const { reconcileBooks } = await import('../src/lib/store.js');
    const dup = { id: 'a', path: 'D:/Books/a.epub', title: 'א', format: 'EPUB' };
    const other = { id: 'b', path: 'D:/Books/b.epub', title: 'ב', format: 'EPUB' };

    const result = reconcileBooks({
      books: [dup, { ...dup }, other],
      scanned: [dup, other],
      folders: ['D:/Books'],
    });

    expect(result.books.map((b) => b.id)).toEqual(['a', 'b']);
  });
});

describe('one scan at a time', () => {
  let store;
  let scan;

  beforeEach(async () => {
    vi.resetModules();
    // A queued follow-up scan from the previous test fires ~400 ms after it
    // finished; let it land on the old bridge before this test installs a new one.
    await new Promise((resolve) => setTimeout(resolve, 520));
    scan = vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40));
      return {
        books: [{ id: 'a', path: 'D:/Books/a.epub', title: 'א', format: 'EPUB', size: 1 }],
        folders: ['D:/Books'],
      };
    });
    window.shoso = {
      isElectron: true,
      info: async () => ({ platform: 'win32', userData: 'C:/data' }),
      onScanProgress: () => () => {},
      onLibraryChanged: () => () => {},
      onOpenFiles: () => () => {},
      scan,
      loadState: async () => null,
      loadLibrary: async () => null,
      saveState: async () => true,
      saveLibrary: async () => true,
    };
    store = await import('../src/lib/store.js');
    await store.bootstrap();
    store.setState({ books: [], folders: ['D:/Books'], trash: [], ignored: [] });
  });

  it('two simultaneous requests share a single walk of the disk', async () => {
    store.setState({ folders: ['D:/Books'] });
    const first = store.rescanLibrary({ silent: true });
    const second = store.rescanLibrary({ silent: true });
    await Promise.all([first, second]);
    expect(scan).toHaveBeenCalledTimes(1);
    expect(store.getState().books.map((b) => b.id)).toEqual(['a']);
  });

  it('a scan whose folders all vanished clears the scanning state', async () => {
    // an unplugged drive used to leave the window "scanning" forever
    scan.mockImplementationOnce(async () => ({ books: [], folders: [] }));
    await store.rescanLibrary({ silent: true });
    expect(store.getState().scanStatus).toBeNull();
  });

  it('a change that arrives mid-scan runs once more afterwards, not many times', async () => {
    const first = store.rescanLibrary({ silent: true });
    store.rescanLibrary({ silent: true });
    store.rescanLibrary({ silent: true });
    store.rescanLibrary({ silent: true });
    await first;
    await new Promise((resolve) => setTimeout(resolve, 900));
    expect(scan).toHaveBeenCalledTimes(2);
    expect(store.getState().scanStatus).toBeNull();
  });
});
