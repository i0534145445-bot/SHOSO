import { describe, it, expect, beforeEach } from 'vitest';
import {
  bootstrap, getState, setState, removeBook, restoreBook, purgeBook,
  deleteSelection, toggleSelect, saveProgress, addBookmark, addHighlight,
  toggleFavorite, createCollection, toggleInCollection, reconcileBooks,
  rescanLibrary, mergeBooks,
} from '../src/lib/store.js';

/**
 * The Trash is where the library list showed its worst behaviour:
 *   1. a book that was removed came back on the next scan (its file is still
 *      on disk), so the library "refused" to forget anything;
 *   2. restoring a book brought the book back but not its place in it – the
 *      progress, bookmarks, highlights, favourite flag and shelves were gone;
 *   3. removing a selected book left its id in the selection, so the selection
 *      bar counted a book that was no longer there.
 */

const book = (i) => ({
  id: `b${i}`,
  path: `C:\\books\\b${i}.epub`,
  dir: 'C:\\books',
  fileName: `b${i}.epub`,
  title: `ספר ${i}`,
  author: 'מחבר',
  format: 'EPUB',
  size: 1000,
  addedAt: 1700000000000 + i,
});

beforeEach(async () => {
  localStorage.clear();
  await bootstrap();
  setState({
    books: [book(1), book(2)], folders: ['C:\\books'], trash: [], selection: [],
    progress: {}, bookmarks: {}, highlights: {}, favorites: [], toRead: [],
    collections: [], recent: [],
  });
});

describe('a removed book stays removed', () => {
  it('a scan does not put a trashed book back in the library', () => {
    removeBook('b1');
    expect(getState().books.map((b) => b.id)).toEqual(['b2']);

    const result = reconcileBooks({
      books: getState().books,
      scanned: [book(1), book(2)],
      folders: ['C:\\books'],
      pruneMissing: true,
      trashed: getState().trash,
    });

    expect(result.books.map((b) => b.id)).toEqual(['b2']);
    expect(result.added).toBe(0);
  });

  it('matches the trash by path too, so a re-scanned id never resurrects it', () => {
    removeBook('b1');
    const renamed = { ...book(1), id: 'b1-new' };
    const result = reconcileBooks({
      books: getState().books,
      scanned: [renamed, book(2)],
      folders: ['C:\\books'],
      pruneMissing: true,
      trashed: getState().trash,
    });
    expect(result.books.map((b) => b.id)).toEqual(['b2']);
  });

  it('rescanLibrary itself honours the trash', async () => {
    // the scan bridge is absent in the test environment, so the library must
    // simply not lose or gain anything – what matters is that the trashed id
    // is part of the reconciliation input.
    removeBook('b1');
    const before = getState().books.length;
    await rescanLibrary({ silent: true });
    expect(getState().books.length).toBe(before);
    expect(getState().books.map((b) => b.id)).toEqual(['b2']);
  });
});

describe('restoring a book restores the reading', () => {
  it('keeps progress, bookmarks, highlights, favourite and shelves', () => {
    saveProgress('b1', { percent: 42, page: 7 });
    addBookmark('b1', { page: 7, label: 'סימנייה' });
    addHighlight('b1', { quote: 'ציטוט', color: 'yellow' });
    toggleFavorite('b1');
    const shelf = createCollection('מדף');
    toggleInCollection(shelf, 'b1');

    const progressBefore = getState().progress.b1;
    const marksBefore = getState().bookmarks.b1;
    const highlightsBefore = getState().highlights.b1;

    removeBook('b1');
    // while it sits in the trash nothing of that leaks into the library view
    expect(getState().progress.b1).toBeUndefined();
    expect(getState().bookmarks.b1).toBeUndefined();

    restoreBook('b1');

    expect(getState().books.map((b) => b.id)).toEqual(['b1', 'b2']);
    expect(getState().progress.b1).toMatchObject({ percent: progressBefore.percent, page: 7 });
    expect(getState().bookmarks.b1.map((m) => m.label)).toEqual(marksBefore.map((m) => m.label));
    expect(getState().highlights.b1.map((h) => h.quote)).toEqual(highlightsBefore.map((h) => h.quote));
    expect(getState().favorites).toContain('b1');
    expect(getState().collections.find((c) => c.id === shelf).bookIds).toContain('b1');
    // the snapshot does not keep living in the trash entry
    expect(getState().trash).toEqual([]);
  });

  it('a book whose trash entry was written by an older version still restores', () => {
    setState({ books: [book(2)], trash: [{ ...book(1), removedAt: 1 }] });
    restoreBook('b1');
    // an entry from an older build has no remembered position – it is appended
    expect(getState().books.map((b) => b.id).sort()).toEqual(['b1', 'b2']);
  });

  it('deleteSelection keeps the snapshot as well', () => {
    saveProgress('b2', { percent: 55 });
    toggleSelect('b2');
    deleteSelection();
    expect(getState().progress.b2).toBeUndefined();
    restoreBook('b2');
    expect(getState().progress.b2.percent).toBe(55);
  });

  it('purging really drops everything', () => {
    saveProgress('b1', { percent: 10 });
    removeBook('b1');
    purgeBook('b1');
    restoreBook('b1');
    expect(getState().trash).toEqual([]);
    expect(getState().books.map((b) => b.id)).toEqual(['b2']);
  });
});

describe('deleting for good survives the next scan', () => {
  it('a purged book is not resurrected by a scan of its folder', () => {
    removeBook('b1');
    purgeBook('b1');
    const result = reconcileBooks({
      books: getState().books,
      scanned: [book(1), book(2)],
      folders: ['C:\\books'],
      pruneMissing: true,
      trashed: getState().trash,
      ignored: getState().ignored,
    });
    expect(result.books.map((b) => b.id)).toEqual(['b2']);
  });

  it('importing the file on purpose forgets the permanent deletion', () => {
    removeBook('b1');
    purgeBook('b1');
    expect(getState().ignored.length).toBe(1);
    mergeBooks([book(1)]);
    expect(getState().ignored).toEqual([]);
    const result = reconcileBooks({
      books: getState().books,
      scanned: [book(1), book(2)],
      folders: ['C:\\books'],
      trashed: getState().trash,
      ignored: getState().ignored,
    });
    expect(result.books.map((b) => b.id).sort()).toEqual(['b1', 'b2']);
  });

  it('emptying the trash marks every entry as gone for good', () => {
    removeBook('b1');
    removeBook('b2');
    purgeBook();
    expect(getState().trash).toEqual([]);
    expect(getState().ignored.length).toBe(2);
  });
});

describe('selection never counts a book that is gone', () => {
  it('removeBook clears the id out of the selection', () => {
    toggleSelect('b1');
    removeBook('b1');
    expect(getState().selection).toEqual([]);
  });
});
