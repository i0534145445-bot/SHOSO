/**
 * Application store – a tiny observable state container (no external deps).
 *
 * Holds the book library, reading progress, bookmarks, collections and
 * reader settings, and persists everything (Electron: JSON in
 * %APPDATA%/SHOSO Books, browser: localStorage).
 */

import { startTransition, useRef, useSyncExternalStore } from 'react';
import {
  initPlatform,
  appInfo,
  isDesktop,
  loadPersistedState,
  savePersistedState,
  loadPersistedLibrary,
  savePersistedLibrary,
  booksFromFiles,
  pickFolders,
  pickFiles,
  pathForFile,
  onLibraryChanged,
  onOpenFiles,
  openFilesAtLaunch,
  listUserFonts,
  addUserFonts,
  removeUserFont,
  mediaUrl,
  resetAppData,
} from './platform.js';
import { registerUserFonts, registerUserFontBlob, forgetUserFont, userFontFamily } from './userfonts.js';
import { bookHaystack, matchesQuery, collate, normalize } from './format.js';
import { bookGenres, genresList, booksOfGenre, parseGenreInput } from './genres.js';
import { onCoverExtracted } from './covers.js';

export const READER_THEMES = ['light', 'sepia', 'dark', 'night', 'console'];
/** Readera colour modes, in Readera's own order. */
/** ReadEra's four colour modes, in ReadEra's order: Normal, Sepia, Night, Console. */
export const COLOR_MODES = [
  { id: 'light', label: 'רגיל' },
  { id: 'sepia', label: 'ספיה' },
  { id: 'dark', label: 'לילה' },
  { id: 'console', label: 'קונסול' },
];
/** The reader's font list, mirroring ReadEra's FONT FACE options. */
/**
 * The faces the app ships with. `coverage` is what the font file itself carries:
 * Merriweather and Roboto are Latin-only, so Hebrew falls back glyph by glyph –
 * which is exactly why one font could look like another, and why niqqud drifted
 * into a different face. Saying so in the picker is the honest fix.
 */
export const FONT_FAMILIES = [
  // The book's own embedded fonts, if it has any, come first: that is how the
  // book was designed to look.
  { id: 'book', label: 'גופן הספר', value: "'Merriweather', 'Noto Serif Hebrew', Georgia, serif", book: true, coverage: null },
  // Hebrew-first faces. Each one is a genuinely different typeface, so picking
  // it visibly changes the page – the coverage chip tells what the file has.
  { id: 'frank', label: 'Frank Ruhl Libre', value: "'Frank Ruhl Libre', 'Noto Serif Hebrew', Georgia, serif", coverage: { ok: true, latin: true, hebrew: true, niqqud: true } },
  { id: 'hebrew-serif', label: 'Noto Serif Hebrew', value: "'Noto Serif Hebrew', 'Frank Ruhl Libre', Georgia, serif", coverage: { ok: true, latin: true, hebrew: true, niqqud: true } },
  { id: 'david', label: 'David Libre', value: "'David Libre', 'Noto Serif Hebrew', Georgia, serif", coverage: { ok: true, latin: true, hebrew: true, niqqud: true } },
  { id: 'heebo', label: 'Heebo', value: "'Heebo', 'Noto Sans Hebrew', system-ui, sans-serif", coverage: { ok: true, latin: true, hebrew: true, niqqud: true } },
  { id: 'hebrew-sans', label: 'Noto Sans Hebrew', value: "'Noto Sans Hebrew', 'Heebo', system-ui, sans-serif", coverage: { ok: true, latin: true, hebrew: true, niqqud: true } },
  { id: 'rubik', label: 'Rubik', value: "'Rubik', 'Noto Sans Hebrew', system-ui, sans-serif", coverage: { ok: true, latin: true, hebrew: true, niqqud: true } },
  // Latin-only faces: they still exist for English books, and the reader says
  // so instead of pretending the Hebrew changed.
  { id: 'serif', label: 'Merriweather (לטינית)', value: "'Merriweather', 'Noto Serif Hebrew', Georgia, serif", coverage: { ok: true, latin: true, hebrew: false, niqqud: false } },
  { id: 'sans', label: 'Roboto (לטינית)', value: "'Roboto', 'Noto Sans Hebrew', system-ui, sans-serif", coverage: { ok: true, latin: true, hebrew: false, niqqud: false } },
  { id: 'mono', label: 'Monospace', value: "'Consolas', 'Courier New', monospace", coverage: null },
];

/** Bundled faces plus every font the reader added to the app. */
export function fontOptions(settings = state) {
  const custom = (settings.customFonts || []).map((font) => ({
    id: `user:${font.file}`,
    label: font.label || font.file,
    // Hebrew-capable faces stay first in the stack; the bundled serif catches
    // the glyphs a Latin-only face does not have.
    value: `"${userFontFamily(font)}", 'Noto Serif Hebrew', 'Merriweather', Georgia, serif`,
    custom: true,
    coverage: font.coverage || null,
    file: font.file,
  }));
  return [...FONT_FAMILIES, ...custom];
}

export const DEFAULT_READER = {
  theme: 'dark',
  fontSize: 18,
  fontWeight: 400,
  lineHeight: 1.7,
  fontFamily: 'book',
  bookStyles: true, // keep the book's own typography (sizes, italics, alignment)
  margins: 48,
  justify: false,
  hyphenation: true,
  mode: 'scroll', // 'scroll' (אנכי) | 'paginated' (אופקי)
  maxWidth: 900,
  niqqud: true, // show Hebrew vocalisation
  autoScroll: false, // automatic reading
  autoScrollSpeed: 20, // 5 (slow) – 60 (fast)
};

const DEFAULT_STATE = {
  books: [],
  folders: [],
  collections: [],
  favorites: [],
  toRead: [],
  recent: [],
  trash: [],
  ignored: [], // paths the reader deleted for good – a scan must not bring them back
  progress: {}, // bookId -> { chapter, scroll, page, percent, updatedAt, finished, totalChapters, totalPages }
  bookmarks: {}, // bookId -> [{ id, chapter, scroll, page, label, createdAt }]
  highlights: {}, // bookId -> [{ id, chapter, quote, color, createdAt }]
  readingStats: {}, // bookId -> seconds
  currentBookId: null,
  view: 'home',
  detailBookId: null,
  detailReturn: 'books', // where a detail screen was opened from
  theme: 'dark',
  accent: 'violet',
  sidebarCollapsed: false,
  drawerOpen: false,
  selection: [], // library selection mode, like ReadEra
  // How the library keeps itself in step with the disk – all of it controllable.
  scan: { onStart: true, watch: true, pruneMissing: true, folderRemoval: 'trash' },
  // Genres the reader added by hand – they survive rescans, which rewrite books.
  customGenres: {},
  query: '',
  sort: { key: 'title', dir: 'asc' },
  layout: 'full', // ReadEra views: full | brief | thumbs | grid
  reader: { ...DEFAULT_READER },
  scanStatus: null,
  toasts: [],
  // Fonts the reader added to the app (desktop: read from the data folder).
  customFonts: [],
};

let state = { ...DEFAULT_STATE };
const listeners = new Set();
let saveTimer = null;
let persistLibraryTimer = null;

export const getState = () => state;

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

const PERSISTED = new Set([
  'folders', 'collections', 'favorites', 'toRead', 'trash', 'recent',
  'ignored', 'progress', 'bookmarks', 'highlights', 'readingStats', 'view', 'theme', 'accent',
  'sidebarCollapsed', 'sort', 'layout', 'reader', 'currentBookId', 'scan', 'customGenres',
]);

function notify() {
  listeners.forEach((fn) => fn());
}

function emit(changedKeys) {
  notify();
  // Transient UI state (query, drawer, toasts, scrolling) must not trigger a
  // disk write – serialising the whole library on every keystroke was pure I/O.
  if (!changedKeys || changedKeys.some((key) => PERSISTED.has(key))) scheduleSave();
}

export function setState(patch) {
  const next = typeof patch === 'function' ? patch(state) : patch;
  state = { ...state, ...next };
  emit(Object.keys(next));
}

/* ------------------------------------------------------------------ */
/* Selector hook                                                       */
/* ------------------------------------------------------------------ */

const shallowEqual = (a, b) => {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) if (!Object.is(a[i], b[i])) return false;
    return true;
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) return false;
    for (const key of keysA) if (!Object.is(a[key], b[key])) return false;
    return true;
  }
  return false;
};

export function useStore(selector = (s) => s) {
  const cache = useRef({ state: null, value: undefined });

  const getSnapshot = () => {
    const current = cache.current;
    if (current.state !== state) {
      const next = selector(state);
      current.value = shallowEqual(current.value, next) ? current.value : next;
      current.state = state;
    }
    return current.value;
  };

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/* ------------------------------------------------------------------ */
/* Persistence                                                         */
/* ------------------------------------------------------------------ */

const PERSIST_KEYS = [
  'folders', 'collections', 'favorites', 'toRead', 'trash', 'recent',
  'trash', 'ignored', 'progress', 'bookmarks', 'highlights', 'readingStats', 'view', 'theme', 'accent',
  'sidebarCollapsed', 'sort', 'layout', 'reader', 'currentBookId', 'scan', 'customGenres',
];


const serialize = () => {
  const out = {};
  for (const key of PERSIST_KEYS) out[key] = state[key];
  return out;
};

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => savePersistedState(serialize()), 400);
}

function scheduleLibrarySave() {
  clearTimeout(persistLibraryTimer);
  persistLibraryTimer = setTimeout(() => {
    if (isDesktop) savePersistedLibrary({ books: state.books, savedAt: Date.now() });
  }, 1500);
}

/* ------------------------------------------------------------------ */
/* Boot                                                                */
/* ------------------------------------------------------------------ */

export async function bootstrap() {
  await initPlatform();
  const [savedState, savedLibrary] = await Promise.all([loadPersistedState(), loadPersistedLibrary()]);
  const patch = {};

  if (savedState && typeof savedState === 'object') {
    for (const key of PERSIST_KEYS) {
      if (savedState[key] !== undefined) patch[key] = savedState[key];
    }
  }
  if (savedLibrary && Array.isArray(savedLibrary.books) && savedLibrary.books.length) {
    patch.books = savedLibrary.books;
  }
  if (patch.books) {
    // Older desktop builds saved the browser demo books (blob: paths that die
    // with the process). They can never be opened again – drop them on load.
    patch.books = patch.books.filter((b) => !(isDesktop && b && b.dir === 'ספרי דמו' && String(b.path || '').startsWith('blob:')));
    const ids = new Set(patch.books.map((b) => b.id));
    patch.favorites = (patch.favorites || []).filter((id) => ids.has(id));
    patch.recent = (patch.recent || []).filter((id) => ids.has(id));
    patch.collections = (patch.collections || []).map((c) => ({
      ...c,
      bookIds: (c.bookIds || []).filter((id) => ids.has(id)),
    }));
    if (patch.currentBookId && !ids.has(patch.currentBookId)) patch.currentBookId = null;
  }
  // Books that an older build "deleted" but a scan put straight back sat in the
  // library and in the trash at the same time. The one in the library wins.
  if (Array.isArray(patch.trash) && Array.isArray(patch.books)) {
    const alive = new Set(patch.books.map((b) => b.id));
    patch.trash = patch.trash.filter((b) => b && !alive.has(b.id));
  }

  // Defensive sanitation
  const num = (value, fallback, min, max) => {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  };
  patch.reader = { ...DEFAULT_READER, ...(patch.reader || {}) };
  if (typeof patch.customGenres !== 'object' || patch.customGenres === null) patch.customGenres = {};
  patch.reader.fontSize = num(patch.reader.fontSize, 18, 12, 32);
  patch.reader.lineHeight = num(patch.reader.lineHeight, 1.7, 1.2, 2.4);
  patch.reader.fontWeight = num(patch.reader.fontWeight, 400, 300, 700);
  patch.reader.margins = num(patch.reader.margins, 48, 0, 120);
  patch.reader.maxWidth = num(patch.reader.maxWidth, 900, 480, 1100);
  if (!READER_THEMES.includes(patch.reader.theme)) patch.reader.theme = 'dark';
  if (!['scroll', 'paginated'].includes(patch.reader.mode)) patch.reader.mode = 'scroll';
  if (!patch.sort || typeof patch.sort !== 'object' || !patch.sort.key) {
    patch.sort = { key: 'title', dir: 'asc' };
  }
  for (const key of ['collections', 'favorites', 'toRead', 'trash', 'ignored', 'recent', 'folders']) {
    if (!Array.isArray(patch[key])) patch[key] = [];
  }
  if (typeof patch.progress !== 'object' || patch.progress === null) patch.progress = {};
  if (typeof patch.bookmarks !== 'object' || patch.bookmarks === null) patch.bookmarks = {};
  if (typeof patch.highlights !== 'object' || patch.highlights === null) patch.highlights = {};
  if (typeof patch.readingStats !== 'object' || patch.readingStats === null) patch.readingStats = {};
  patch.collections = patch.collections
    .filter((c) => c && typeof c === 'object')
    .map((c) => ({
      id: String(c.id || Math.random().toString(36).slice(2)),
      name: String(c.name || 'מדף'),
      bookIds: Array.isArray(c.bookIds) ? c.bookIds : [],
      createdAt: c.createdAt || Date.now(),
    }));
  patch.scan = {
    onStart: true, watch: true, pruneMissing: true, folderRemoval: 'trash',
    ...(patch.scan && typeof patch.scan === 'object' ? patch.scan : {}),
  };
  if (!['trash', 'keep'].includes(patch.scan.folderRemoval)) patch.scan.folderRemoval = 'trash';
  if (!['dark', 'light'].includes(patch.theme)) patch.theme = 'dark';
  if (patch.layout === 'list') patch.layout = 'full';
  if (patch.layout === 'thumbnails') patch.layout = 'thumbs';
  if (!['full', 'brief', 'thumbs', 'grid'].includes(patch.layout)) patch.layout = 'full';

  // A book the user double-clicked in Explorer beats the restored position:
  // the app used to reopen the previous book and leave the new file hidden.
  // The list is pulled here (never pushed at us) so a message sent while the
  // page was still loading cannot be missed.
  const launch = await openFilesAtLaunch();
  if (launch.length) {
    patch.currentBookId = null;
    patch.view = 'books';
  }

  // The fonts folder on disk is the truth; registering them here means the
  // reader's font list is complete on the very first render.
  if (isDesktop) {
    const fonts = await listUserFonts();
    patch.customFonts = fonts;
    registerUserFonts(fonts);
    // What each file can actually draw (Hebrew? niqqud?) is read from the font
    // itself, after the first paint so the window opens immediately.
    setTimeout(() => { refreshFontCoverage().catch(() => {}); }, 0);
  }

  state = { ...state, ...patch };
  applyTheme();
  emit();
  await seedDemoIfEmpty();
  followDisk();
  if (launch.length) await openPaths(launch).catch(() => {});
  return state;
}

/**
 * The disk can change behind the reader's back: files copied into a watched
 * folder, renamed, deleted, or a folder that is not mounted right now. The
 * main-process scan is the single owner of that truth, so the library is
 * reconciled on start-up and whenever a folder reports a change.
 */
let following = false;
function followDisk() {
  if (!isDesktop || following) return;
  following = true;
  if (state.scan.watch) {
    onLibraryChanged?.((folder) => {
      rescanLibrary({ folders: [folder], silent: true }).catch(() => {});
    });
  }
  // A book double-clicked in Explorer ("Open with SHOSO Books") – it goes into
  // the library *and* opens; adding it silently left the reader on the old book.
  onOpenFiles?.((paths) => { openPaths(paths).catch(() => {}); });
  // A cover drawn at display time (a PDF's first page) is kept with the book.
  onCoverExtracted((bookId, url) => setBookCover(bookId, url));
  if (state.scan.onStart && state.folders.length) {
    // after the first paint, so the window is usable immediately
    setTimeout(() => { rescanLibrary({ silent: true }).catch(() => {}); }, 400);
  }
}

/**
 * Browser builds start empty (there is no filesystem to scan), so seed the
 * demo library once so the app – and the CI screenshots – show real content.
 * Desktop builds never do this: they scan real folders.
 */
async function seedDemoIfEmpty() {
  if (typeof window === 'undefined') return;
  if (import.meta.env && import.meta.env.VITEST) return;
  // Demo books belong to the browser preview only. In the installed app they
  // looked like real books that the reader never added – and they came back
  // every time the library was emptied.
  if (isDesktop) return;
  if (state.books.length) return;
  if (window.localStorage?.getItem('shoso:no-demo') === '1') return;
  try {
    const { createDemoBooks } = await import('./demo.js');
    mergeBooks(await createDemoBooks());
  } catch (err) {
    // A missing demo is not fatal – the empty state still works.
    // eslint-disable-next-line no-console
    console.warn('demo seed skipped', err);
  }
}

function applyTheme() {
  const root = document.documentElement;
  root.dataset.theme = state.theme;
  root.dataset.accent = state.accent;
}

/* ------------------------------------------------------------------ */
/* Toasts                                                              */
/* ------------------------------------------------------------------ */

let toastSeq = 0;
export function toast(message, kind = 'info') {
  toastSeq += 1;
  const id = `t-${toastSeq}-${Date.now()}`;
  setState({ toasts: [...state.toasts, { id, message, kind }] });
  setTimeout(() => {
    setState({ toasts: state.toasts.filter((t) => t.id !== id) });
  }, 4200);
}

/* ------------------------------------------------------------------ */
/* Library actions                                                     */
/* ------------------------------------------------------------------ */

/** id -> book index, rebuilt only when the books array itself is replaced. */
let indexSource = null;
let bookIndex = new Map();

const indexOf = () => {
  if (indexSource !== state.books) {
    indexSource = state.books;
    bookIndex = new Map(state.books.map((b) => [b.id, b]));
  }
  return bookIndex;
};

export const bookById = (id) => (id ? indexOf().get(id) || null : null);

/**
 * Screens that hang off a list (a book, an author, a format, a shelf). They
 * remember where they were opened from so the back arrow – and closing the
 * reader – land where the reader expects.
 */
const DETAIL_VIEWS = new Set(['book', 'author', 'format', 'collection', 'genre']);

/* ------------------------------------------------------------------ */
/* Factory reset                                                      */
/* ------------------------------------------------------------------ */

export const RESET_SCOPES = ['settings', 'library', 'all'];

/** A fresh copy of a default value – arrays and objects must not be shared. */
const freshDefault = (key) => {
  const value = DEFAULT_STATE[key];
  if (Array.isArray(value)) return [];
  if (value && typeof value === 'object') return { ...value };
  return value;
};

const RESET_LIBRARY_KEYS = [
  'books', 'folders', 'collections', 'favorites', 'toRead', 'recent', 'trash', 'ignored',
  'progress', 'bookmarks', 'highlights', 'readingStats', 'customGenres',
  'currentBookId', 'detailBookId', 'selection', 'query',
];

/**
 * Put the app back to how it looked on the very first launch.
 *
 *   'settings' – theme, accent, layout, sorting, library scan rules and the
 *                whole reader card. Books, progress and marks stay.
 *   'library'  – forget the books and everything read into them (progress,
 *                bookmarks, highlights, shelves, favourites, reading time).
 *   'all'      – both, plus the fonts that were added to the app.
 *
 * The books themselves are files on the user's disk and are never deleted;
 * only the app's own data folder is emptied.
 */
export async function resetApp(scope = 'all') {
  const mode = RESET_SCOPES.includes(scope) ? scope : 'all';
  clearTimeout(saveTimer);
  clearTimeout(persistLibraryTimer);

  const patch = {};
  if (mode === 'settings' || mode === 'all') {
    patch.theme = freshDefault('theme');
    patch.accent = freshDefault('accent');
    patch.layout = freshDefault('layout');
    patch.sort = freshDefault('sort');
    patch.sidebarCollapsed = freshDefault('sidebarCollapsed');
    patch.scan = freshDefault('scan');
    patch.reader = { ...DEFAULT_READER };
  }
  if (mode === 'library' || mode === 'all') {
    RESET_LIBRARY_KEYS.forEach((key) => { patch[key] = freshDefault(key); });
    patch.view = 'home';
    patch.drawerOpen = false;
  }

  if (mode === 'all') {
    const fonts = state.customFonts || [];
    for (const font of fonts) {
      try { await removeUserFont(font.file); } catch { /* already gone */ }
      forgetUserFont(font.file);
    }
    patch.customFonts = [];
    registerUserFonts([]);
    // Empty the app's data folder: state, library, extracted covers, fonts.
    await resetAppData({ fonts: true });
  }

  setState(patch);
  if (isDesktop && patch.books) await savePersistedLibrary({ books: [], savedAt: Date.now() });
  // The browser preview seeds demo books into an empty library on load; a
  // deliberate reset must survive a refresh instead of quietly refilling.
  if (patch.books) {
    try { window.localStorage?.setItem('shoso:no-demo', '1'); } catch { /* private mode */ }
  }
  await savePersistedState(serialize());
  toast(mode === 'settings' ? 'ההגדרות אופסו' : 'האפליקציה אופסה', 'success');
  return mode;
}

export function setView(view, detailBookId = null) {
  const patch = { view, detailBookId, selection: [] };
  if (DETAIL_VIEWS.has(view)) {
    patch.detailReturn = DETAIL_VIEWS.has(state.view) ? state.detailReturn || 'books' : state.view;
  }
  // Switching screens is a transition: the current screen stays responsive
  // while the next one renders, so a big library never freezes the click.
  startTransition(() => setState(patch));
}

/** Step back out of a detail screen, to wherever it was opened from. */
export function goBack() {
  setView(state.detailReturn || 'books');
}

/** The middle step between the library and the reader: the book description. */
export function openBookDetails(bookId) {
  setView('book', bookId);
}

export function setQuery(query) {
  setState({ query });
}

export function setSort(sort) {
  setState({ sort });
}

export function setLayout(layout) {
  setState({ layout });
}

export function setTheme(theme) {
  setState({ theme });
  applyTheme();
}

/** Scan / removal preferences, saved with the rest of the settings. */
export function setScanOption(key, value) {
  setState({ scan: { ...state.scan, [key]: value } });
}

export function setAccent(accent) {
  setState({ accent });
  applyTheme();
}

/** Readera's navigation drawer (overlay, not a docked column). */
/* ------------------------------------------------------------------ */
/* Selection (ReadEra's tap-to-select in the library)                  */
/* ------------------------------------------------------------------ */

export const selectionIds = () => state.selection;

export function toggleSelect(bookId) {
  const has = state.selection.includes(bookId);
  setState({ selection: has ? state.selection.filter((id) => id !== bookId) : [...state.selection, bookId] });
}

export function clearSelection() {
  if (state.selection.length) setState({ selection: [] });
}

export function selectAll(ids) {
  setState({ selection: [...ids] });
}

export function openSelection() {
  const id = state.selection[0];
  if (!id) return;
  setState({ selection: [] });
  openBookFrom(id, state.view);
}

export function deleteSelection() {
  const ids = state.selection;
  if (!ids.length) return;
  const books = state.books.filter((b) => !ids.includes(b.id));
  let rest = { progress: state.progress, bookmarks: state.bookmarks, highlights: state.highlights,
    favorites: state.favorites, toRead: state.toRead, recent: state.recent, collections: state.collections };
  const removed = [];
  state.books.filter((b) => ids.includes(b.id)).forEach((b) => {
    const reading = readingSnapshot(b.id, state);
    removed.push({
      ...b,
      removedAt: Date.now(),
      index: state.books.findIndex((x) => x.id === b.id),
      ...(reading ? { reading } : {}),
    });
    rest = withoutBook({ ...state, ...rest }, b.id);
  });
  setState({
    books,
    ...rest,
    trash: [...removed, ...state.trash].slice(0, 200),
    selection: [],
  });
  scheduleLibrarySave();
  toast(ids.length === 1 ? 'הספר הועבר לאשפה' : `${ids.length} ספרים הועברו לאשפה`, 'info');
}

export function addSelectionToCollection(collectionId) {
  const ids = state.selection;
  if (!ids.length) return;
  setState({
    collections: state.collections.map((c) => (
      c.id === collectionId ? { ...c, bookIds: [...new Set([...c.bookIds, ...ids])] } : c
    )),
    selection: [],
  });
  const name = state.collections.find((c) => c.id === collectionId)?.name || 'מדף';
  toast(`נוסף ל${name}`, 'success');
}

export function toggleSidebar(force) {
  const next = typeof force === 'boolean' ? force : !state.drawerOpen;
  setState({ drawerOpen: next });
}

export function closeDrawer() {
  if (state.drawerOpen) setState({ drawerOpen: false });
}

export function updateReader(patch) {
  setState({ reader: { ...state.reader, ...patch } });
}

export function mergeBooks(newBooks) {
  const existing = new Map(state.books.map((b) => [b.id, b]));
  const added = [];
  const paths = new Set();
  for (const book of newBooks) {
    if (book.path) paths.add(flatPath(book.path));
    if (!existing.has(book.id)) added.push(book);
    existing.set(book.id, { ...existing.get(book.id), ...book });
  }
  const merged = [...existing.values()];
  // Importing a file on purpose beats a previous "delete for good".
  const ignored = (state.ignored || []).filter((p) => !paths.has(p));
  setState(ignored.length === (state.ignored || []).length ? { books: merged } : { books: merged, ignored });
  scheduleLibrarySave();
  return added;
}

export async function importFolders() {
  setState({ scanStatus: { phase: 'picking' } });
  try {
    const { paths, files } = await pickFolders();
    if (!paths.length && !files.length) {
      setState({ scanStatus: null });
      return;
    }
    if (paths.length) {
      setState({ scanStatus: { phase: 'scanning', done: 0, total: 0 } });
      const scanned = (await runScan(paths)).books;
      const added = mergeBooks(scanned);
      setState({
        folders: [...new Set([...state.folders, ...paths])],
        scanStatus: null,
      });
      toast(added.length ? `נוספו ${added.length} ספרים לספרייה` : 'לא נמצאו ספרים חדשים', added.length ? 'success' : 'info');
    } else if (files.length) {
      const scanned = await booksFromFiles(files);
      const added = mergeBooks(scanned);
      setState({ scanStatus: null });
      toast(added.length ? `נוספו ${added.length} ספרים לספרייה` : 'לא נמצאו קבצי ספרים', added.length ? 'success' : 'info');
    }
  } catch (err) {
    setState({ scanStatus: null });
    toast(`שגיאה בייבוא: ${err.message}`, 'error');
  }
}

/**
 * The main process owns scanning: it walks the folders, reads each file once
 * (metadata + cover) and says which folders it could actually read. This
 * wrapper only forwards the request and normalises the answer.
 */
async function runScan(paths) {
  const bridge = typeof window !== 'undefined' && window.shoso;
  if (!bridge) return { books: [], folders: [] };
  // A big folder reports thousands of files. Every report used to re-render
  // the whole window (the store notifies every subscriber), which is what made
  // scanning feel like a freeze. Ten updates a second is plenty for a progress
  // line and leaves the interface responsive.
  let lastReport = 0;
  let lastTotal = -1;
  const onProgress = bridge.onScanProgress?.((p) => {
    const now = Date.now();
    const total = p.total || 0;
    if (now - lastReport < 150 && total === lastTotal) return;
    if (now - lastReport < 60) return;
    lastReport = now;
    lastTotal = total;
    setState({ scanStatus: { phase: 'scanning', done: p.done, total: p.total, file: p.file } });
  });
  try {
    // Hand the previous entries over so an unchanged file is not re-parsed.
    const known = state.books.filter((b) => b.path).map((b) => ({ ...b }));
    const result = await bridge.scan(paths, known);
    return Array.isArray(result) ? { books: result, folders: paths } : { books: result.books || [], folders: result.folders || [] };
  } finally {
    if (typeof onProgress === 'function') onProgress();
  }
}

const flatPath = (value) => String(value || '').replace(/\\/g, '/').replace(/\/+$/, '');

const underFolder = (bookPath, folder) => {
  const book = flatPath(bookPath);
  const root = flatPath(folder);
  return Boolean(book && root) && (book === root || book.startsWith(`${root}/`));
};

/**
 * Pure reconciliation step: given what the library holds and what a scan found,
 * decide what stays, what is new and what is gone. Books that were imported one
 * by one (not from a scanned folder) are never touched, and a folder that did
 * not answer keeps its books.
 */
export function reconcileBooks({ books, scanned, folders, pruneMissing = true, trashed = [], ignored = [] }) {
  // A book the reader deleted is still on disk – it lives in the trash. Without
  // this, every scan (and every start) quietly put it back into the library.
  const deleted = new Set(trashed.map((b) => b.id));
  const deletedPaths = new Set(trashed.map((b) => flatPath(b.path)).filter(Boolean));
  const goneForGood = new Set((ignored || []).map((p) => flatPath(p)).filter(Boolean));
  const isTrashed = (book) => deleted.has(book.id)
    || deletedPaths.has(flatPath(book.path))
    || goneForGood.has(flatPath(book.path));

  const seen = new Set(scanned.map((b) => b.id));
  const existing = new Map(books.map((b) => [b.id, b]));
  const reachable = folders && folders.length ? folders : [];
  const fromScanned = (book) => reachable.some((folder) => underFolder(book.path, folder));

  let added = 0;
  const merged = [];
  const takenIds = new Set();
  const takenPaths = new Set();
  for (const book of scanned) {
    if (isTrashed(book)) { seen.delete(book.id); continue; }
    // The same file can be reported twice – two watched folders that overlap
    // (a parent and a child), the same folder added twice with different
    // capitalisation on Windows, or a scan that ran while another was still
    // going. Each copy used to become another row in the library.
    const path = flatPath(book.path);
    if (takenIds.has(book.id) || (path && takenPaths.has(path))) continue;
    takenIds.add(book.id);
    if (path) takenPaths.add(path);
    const before = existing.get(book.id);
    if (before) merged.push({ ...before, ...book, addedAt: before.addedAt || book.addedAt });
    else {
      added += 1;
      merged.push(book);
    }
  }

  const gone = pruneMissing ? books.filter((b) => (
    b.path
    && !String(b.path).startsWith('blob:')
    && !seen.has(b.id)
    && fromScanned(b)
  )) : [];
  const goneIds = new Set(gone.map((b) => b.id));
  const kept = books.filter((b) => !goneIds.has(b.id) && !fromScanned(b));

  // A library that an older build had already duplicated is healed here too.
  const seenIds2 = new Set();
  const seenPaths2 = new Set();
  const clean = [];
  for (const book of [...merged, ...kept]) {
    const path = flatPath(book.path);
    if (seenIds2.has(book.id) || (path && seenPaths2.has(path))) continue;
    seenIds2.add(book.id);
    if (path) seenPaths2.add(path);
    clean.push(book);
  }

  return { books: clean, added, removed: gone.length, removedIds: [...goneIds] };
}

/**
 * Bring the library in line with what is on disk: new files appear, changed
 * files are refreshed, and books whose file is gone leave the library – but
 * only for folders that answered, so an unplugged drive never empties it.
 */
let scanInFlight = null;
let scanQueued = null;
let lastScanFinishedAt = 0;
const MIN_SCAN_GAP_MS = 5000;

/**
 * One scan at a time. A watched folder can report a dozen changes while the
 * previous scan is still walking the disk; every one of them used to start its
 * own scan, so the app spent its life scanning and the library kept changing
 * under the reader. Extra requests are remembered as a single follow-up run.
 */
export async function rescanLibrary({ folders = null, silent = false, force = false } = {}) {
  if (!isDesktop) return { added: 0, removed: 0 };
  const targets = folders && folders.length ? folders : state.folders;
  if (!targets.length) return { added: 0, removed: 0 };
  if (scanInFlight) {
    // A real change happened while the scan was running: one follow-up, soon.
    scanQueued = { folders, silent: true, force: true, delay: 400 };
    return scanInFlight;
  }
  const since = Date.now() - lastScanFinishedAt;
  if (!force && since < MIN_SCAN_GAP_MS) {
    // The disk reported another change right after a scan. Wait out the gap
    // instead of walking the same folders again, so a chatty folder cannot keep
    // the app scanning forever.
    scanQueued = { folders, silent: true, force: true, delay: MIN_SCAN_GAP_MS - since };
    return { added: 0, removed: 0 };
  }
  scanInFlight = runRescan({ folders: targets, silent });
  try {
    return await scanInFlight;
  } finally {
    scanInFlight = null;
    lastScanFinishedAt = Date.now();
    const next = scanQueued;
    scanQueued = null;
    if (next) {
      const { delay, ...options } = next;
      setTimeout(() => { rescanLibrary(options).catch(() => {}); }, delay || 400);
    }
  }
}

async function runRescan({ folders, silent }) {
  const targets = folders;

  setState({ scanStatus: { phase: 'scanning', done: 0, total: 0 } });
  let added = 0;
  let removed = 0;
  try {
    const { books: scanned, folders: reachable } = await runScan(targets);
    if (!reachable.length) {
      // Nothing answered (an unplugged drive, a folder that was renamed). Say
      // so, and leave the window out of its "scanning" state instead of showing
      // a spinner that never ends.
      setState({ scanStatus: null });
      if (!silent) toast('התיקיות לא נמצאו – ייתכן שהכונן לא מחובר', 'error');
      return { added: 0, removed: 0 };
    }

    const result = reconcileBooks({
      books: state.books,
      scanned,
      folders: reachable,
      pruneMissing: state.scan.pruneMissing,
      trashed: state.trash,
      ignored: state.ignored,
    });
    const books = result.books;
    added = result.added;
    removed = result.removed;

    const ids = new Set(books.map((b) => b.id));
    const without = (list) => list.filter((id) => ids.has(id));

    setState({
      books,
      favorites: without(state.favorites),
      toRead: without(state.toRead),
      recent: without(state.recent),
      collections: state.collections.map((c) => ({ ...c, bookIds: c.bookIds.filter((id) => ids.has(id)) })),
      scanStatus: null,
    });
    scheduleLibrarySave();

    if (!silent && (added || removed)) {
      const parts = [];
      if (added) parts.push(`נוספו ${added}`);
      if (removed) parts.push(`הוסרו ${removed} שקבציהם לא נמצאו`);
      toast(parts.join(' · '), 'info');
    }
    return { added, removed };
  } catch (err) {
    setState({ scanStatus: null });
    if (!silent) toast(`שגיאה בסריקה: ${err.message}`, 'error');
    return { added: 0, removed: 0 };
  }
}

/** A cover extracted at display time (a PDF's first page) is stored for good. */
export function setBookCover(bookId, coverUrl) {
  if (!coverUrl) return;
  const current = bookById(bookId);
  if (!current || current.cover === coverUrl || String(current.cover || '').startsWith('data:')) return;
  setState({
    books: state.books.map((b) => (b.id === bookId ? { ...b, cover: coverUrl, coverChecked: true } : b)),
  });
  scheduleLibrarySave();
}

/** Add books that arrived as absolute paths (drag & drop, Explorer, argv). */
export async function importPaths(paths) {
  const list = (paths || []).filter(Boolean);
  if (!list.length) return 0;
  const scanned = (await runScan(list)).books;
  const added = mergeBooks(scanned);
  toast(added.length ? `נוספו ${added.length} ספרים לספרייה` : 'לא נמצאו ספרים חדשים', added.length ? 'success' : 'info');
  return added.length;
}

/**
 * Open book files the way Explorer hands them over: add them to the library and
 * read the one the user picked. Without this the window kept showing whatever
 * book was open last and the new file was only findable by searching.
 */
export async function openPaths(paths) {
  const list = (paths || []).filter(Boolean);
  if (!list.length) return 0;
  let scanned = [];
  try {
    scanned = (await runScan(list)).books;
  } catch {
    scanned = [];
  }
  if (!scanned.length) {
    toast('הקובץ הזה אינו ספר נתמך', 'error');
    return 0;
  }
  const added = mergeBooks(scanned);
  const target = scanned[0];
  const inLibrary = state.books.find((b) => b.path === target.path) || target;
  if (inLibrary?.id) {
    openBookFrom(inLibrary.id, 'books');
    toast(
      added.length
        ? `"${inLibrary.title || 'הספר'}" נוסף לספרייה ונפתח`
        : `"${inLibrary.title || 'הספר'}" נפתח`,
      'success',
    );
  }
  return added.length;
}

/**
 * Read each user font's coverage once. A Latin-only face makes every font look
 * the same and pushes niqqud into the fallback, so the picker has to say so.
 */
export async function refreshFontCoverage() {
  const fonts = state.customFonts || [];
  if (!fonts.length) return 0;
  const pending = fonts.filter((font) => !font.coverage);
  if (!pending.length) return 0;
  const { analyzeFont } = await import('./fontcoverage.js');
  const analysed = await Promise.all(pending.map(async (font) => {
    try {
      const res = await fetch(mediaUrl(font.path));
      const buffer = await res.arrayBuffer();
      // Same bytes twice: the coverage check and a same-origin @font-face.
      registerUserFontBlob(font, buffer);
      const coverage = await analyzeFont(buffer);
      return [font.file, coverage];
    } catch {
      return [font.file, null];
    }
  }));
  const byFile = new Map(analysed);
  const next = (state.customFonts || []).map((font) => (
    byFile.has(font.file) && byFile.get(font.file)
      ? { ...font, coverage: byFile.get(font.file) }
      : font
  ));
  setState({ customFonts: next });
  return analysed.length;
}

/** Settings → גופנים: add font files to the app. */
export async function addAppFonts() {
  const { fonts, added } = await addUserFonts();
  if (!fonts.length && !added) {
    toast('לא נוספו גופנים', 'info');
    return 0;
  }
  registerUserFonts(fonts);
  setState({ customFonts: fonts });
  refreshFontCoverage().catch(() => {});
  toast(`נוספו ${added} גופנים`, 'success');
  return added;
}

export async function removeAppFont(file) {
  const remaining = await removeUserFont(file);
  forgetUserFont(file);
  // The main process answers with the fonts it has left; if that answer is
  // empty or missing, drop the row locally so the list can never keep a font
  // that is already gone from the folder.
  const base = Array.isArray(remaining) && remaining.some((f) => f && f.file)
    ? remaining
    : (state.customFonts || []);
  const fonts = base.filter((f) => f && f.file !== file);
  registerUserFonts(fonts);
  // Only fall back to the book's font when the deleted one was the active
  // face – deleting a font the reader is not using must not change the page.
  const wasSelected = state.reader.fontFamily === `user:${file}`;
  setState({
    customFonts: fonts,
    ...(wasSelected ? { reader: { ...state.reader, fontFamily: 'book' } } : {}),
  });
  toast('הגופן הוסר', 'info');
}

export async function importFiles() {
  try {
    const { paths, files } = await pickFiles();
    if (!paths.length && !files.length) return;
    if (paths.length) {
      await importPaths(paths);
    } else if (files.length) {
      const scanned = await booksFromFiles(files);
      const added = mergeBooks(scanned);
      toast(added.length ? `נוספו ${added.length} ספרים לספרייה` : 'לא נמצאו קבצי ספרים', added.length ? 'success' : 'info');
    }
  } catch (err) {
    toast(`שגיאה בייבוא: ${err.message}`, 'error');
  }
}

export async function handleDrop(event) {
  event.preventDefault();
  const items = event.dataTransfer?.files;
  if (!items?.length) return;
  const files = Array.from(items);
  // Desktop: use real paths when available
  const paths = files.map((f) => pathForFile(f)).filter(Boolean);
  if (paths.length) {
    await importPaths(paths);
    return;
  }
  const scanned = await booksFromFiles(files);
  const added = mergeBooks(scanned);
  toast(added.length ? `נוספו ${added.length} ספרים לספרייה` : 'לא נמצאו קבצי ספרים', added.length ? 'success' : 'info');
}

/**
 * Everything a book carries besides the file itself, kept with its trash entry
 * so that "שחזר" brings the reader back to where they were.
 */
export function readingSnapshot(bookId, snapshot = state) {
  const collections = {};
  for (const c of snapshot.collections) {
    if (c.bookIds.includes(bookId)) collections[c.id] = true;
  }
  const progress = snapshot.progress[bookId];
  const bookmarks = snapshot.bookmarks[bookId];
  const highlights = snapshot.highlights[bookId];
  const favorite = snapshot.favorites.includes(bookId);
  const toRead = snapshot.toRead.includes(bookId);
  if (!progress && !bookmarks && !highlights && !favorite && !toRead
    && !Object.keys(collections).length) return null;
  return { progress, bookmarks, highlights, favorite, toRead, collections };
}

/** Pull one book out of the library's live lists, returning the leftovers. */
function withoutBook(snapshot, bookId) {
  const progress = { ...snapshot.progress };
  delete progress[bookId];
  const bookmarks = { ...snapshot.bookmarks };
  delete bookmarks[bookId];
  const highlights = { ...snapshot.highlights };
  delete highlights[bookId];
  return {
    progress,
    bookmarks,
    highlights,
    favorites: snapshot.favorites.filter((id) => id !== bookId),
    toRead: snapshot.toRead.filter((id) => id !== bookId),
    recent: snapshot.recent.filter((id) => id !== bookId),
    collections: snapshot.collections.map((c) => (
      c.bookIds.includes(bookId) ? { ...c, bookIds: c.bookIds.filter((id) => id !== bookId) } : c
    )),
  };
}

export function removeBook(bookId) {
  const book = bookById(bookId);
  const reading = readingSnapshot(bookId);
  const rest = withoutBook(state, bookId);
  const trash = book
    ? [{
      ...book,
      removedAt: Date.now(),
      index: state.books.findIndex((b) => b.id === bookId),
      ...(reading ? { reading } : {}),
    }, ...state.trash.filter((b) => b.id !== bookId)].slice(0, 200)
    : state.trash;
  setState({
    books: state.books.filter((b) => b.id !== bookId),
    trash,
    ...rest,
    selection: state.selection.filter((id) => id !== bookId),
    currentBookId: state.currentBookId === bookId ? null : state.currentBookId,
  });
  scheduleLibrarySave();
  toast(`"${book?.title || ''}" הועבר לאשפה`, 'info');
}

/** Readera's Trash: restore a book back into the library. */
export function restoreBook(bookId) {
  const entry = state.trash.find((b) => b.id === bookId);
  if (!entry) return;
  const { removedAt, index, reading, ...clean } = entry;
  const books = [...state.books];
  const at = Number.isInteger(index) && index >= 0 && index <= books.length ? index : books.length;
  books.splice(at, 0, clean);

  const patch = { books, trash: state.trash.filter((b) => b.id !== bookId) };
  if (reading) {
    if (reading.progress) patch.progress = { ...state.progress, [bookId]: reading.progress };
    if (reading.bookmarks) patch.bookmarks = { ...state.bookmarks, [bookId]: reading.bookmarks };
    if (reading.highlights) patch.highlights = { ...state.highlights, [bookId]: reading.highlights };
    if (reading.favorite) patch.favorites = [...new Set([...state.favorites, bookId])];
    if (reading.toRead) patch.toRead = [...new Set([...state.toRead, bookId])];
    const ids = Object.keys(reading.collections || {});
    if (ids.length) {
      patch.collections = state.collections.map((c) => (
        ids.includes(c.id) && !c.bookIds.includes(bookId)
          ? { ...c, bookIds: [...c.bookIds, bookId] }
          : c
      ));
    }
  }
  setState(patch);
  scheduleLibrarySave();
  toast(`"${entry.title}" שוחזר לספרייה`, 'success');
  return clean;
}

/** Permanently delete one trashed book, or empty the whole trash. */
export function purgeBook(bookId = null) {
  const going = bookId ? state.trash.filter((b) => b.id === bookId) : state.trash;
  const paths = going.map((b) => flatPath(b.path)).filter((p) => p && !p.startsWith('blob:'));
  const ignored = [...new Set([...(state.ignored || []), ...paths])].slice(-500);
  setState({
    trash: bookId ? state.trash.filter((b) => b.id !== bookId) : [],
    ignored,
  });
  toast(
    bookId
      ? 'הרשומה נמחקה לצמיתות · הקובץ במחשב נשאר במקומו'
      : 'האשפה רוקנה · קובצי הספרים במחשב נשארו במקומם',
    'info',
  );
}

/** Readera's "To Read" list toggle. */
export function toggleToRead(bookId) {
  const has = state.toRead.includes(bookId);
  setState({
    toRead: has ? state.toRead.filter((id) => id !== bookId) : [...state.toRead, bookId],
  });
}

/** Readera's "Have Read" toggle — marks a book finished / unfinished. */
export function toggleHaveRead(bookId) {
  const p = state.progress[bookId] || {};
  const done = Boolean(p.finished) || (p.percent || 0) >= 100;
  setState({
    progress: {
      ...state.progress,
      [bookId]: done
        ? { ...p, percent: 0, finished: false, updatedAt: Date.now() }
        : { ...p, percent: 100, finished: true, updatedAt: Date.now() },
    },
  });
}

/**
 * Removing a watched folder removes the books that came with it – otherwise the
 * library kept listing books from a folder nobody was watching any more. The
 * files themselves are never touched, and the books land in the trash.
 */
export function removeFolder(folder) {
  if (state.scan.folderRemoval === 'keep') {
    setState({ folders: state.folders.filter((f) => f !== folder) });
    toast('התיקייה הוסרה מהרשימה · הספרים נשארו בספרייה (הקבצים לא נגעו)', 'info');
    return;
  }
  const flat = (p) => String(p || '').replace(/\\/g, '/').replace(/\/+$/, '');
  const foldered = flat(folder);
  const inside = (b) => {
    const bookPath = flat(b && b.path);
    if (!bookPath || bookPath.startsWith('blob:')) return false;
    return bookPath === foldered || bookPath.startsWith(`${foldered}/`);
  };
  const leaving = state.books.filter(inside);
  const ids = leaving.map((b) => b.id);
  let rest = { progress: state.progress, bookmarks: state.bookmarks, highlights: state.highlights,
    favorites: state.favorites, toRead: state.toRead, recent: state.recent, collections: state.collections };
  const removed = [];
  leaving.forEach((b) => {
    const reading = readingSnapshot(b.id, state);
    removed.push({
      ...b,
      removedAt: Date.now(),
      index: state.books.findIndex((x) => x.id === b.id),
      ...(reading ? { reading } : {}),
    });
    rest = withoutBook({ ...state, ...rest }, b.id);
  });
  setState({
    folders: state.folders.filter((f) => f !== folder),
    books: state.books.filter((b) => !ids.includes(b.id)),
    trash: [...removed, ...state.trash].slice(0, 200),
    ...rest,
    selection: state.selection.filter((id) => !ids.includes(id)),
  });
  scheduleLibrarySave();
  toast(
    ids.length
      ? `התיקייה הוסרה · ${ids.length} ספרים עברו לאשפה (הקבצים עצמם לא נמחקו)`
      : 'התיקייה הוסרה מהרשימה (הקבצים לא נמחקו)',
    'info',
  );
}

export function toggleFavorite(bookId) {
  const isFav = state.favorites.includes(bookId);
  setState({
    favorites: isFav ? state.favorites.filter((id) => id !== bookId) : [...state.favorites, bookId],
  });
}

/* ------------------------------------------------------------------ */
/* Collections (shelves)                                               */
/* ------------------------------------------------------------------ */

export function createCollection(name) {
  const id = `col-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  setState({ collections: [...state.collections, { id, name: name.trim() || 'מדף חדש', bookIds: [], createdAt: Date.now() }] });
  return id;
}

export function renameCollection(id, name) {
  setState({ collections: state.collections.map((c) => (c.id === id ? { ...c, name } : c)) });
}

export function deleteCollection(id) {
  setState({ collections: state.collections.filter((c) => c.id !== id) });
}

export function toggleInCollection(collectionId, bookId) {
  setState({
    collections: state.collections.map((c) => {
      if (c.id !== collectionId) return c;
      const has = c.bookIds.includes(bookId);
      return { ...c, bookIds: has ? c.bookIds.filter((id) => id !== bookId) : [...c.bookIds, bookId] };
    }),
  });
}

/* ------------------------------------------------------------------ */
/* Reading progress & bookmarks                                        */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* Highlights – a selected sentence the reader wants to keep           */
/* ------------------------------------------------------------------ */

export function addHighlight(bookId, { chapter = 0, quote = '', color = 'yellow' } = {}) {
  const text = String(quote || '').replace(/\s+/g, ' ').trim();
  if (!bookId || text.length < 2) return null;
  const list = state.highlights[bookId] || [];
  if (list.some((h) => h.quote === text)) return null;
  const item = {
    id: `hl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    chapter,
    quote: text,
    color,
    createdAt: Date.now(),
  };
  setState({ highlights: { ...state.highlights, [bookId]: [...list, item] } });
  toast('הקטע הודגש', 'success');
  return item;
}

export function removeHighlight(bookId, highlightId) {
  const list = state.highlights[bookId] || [];
  const next = list.filter((h) => h.id !== highlightId);
  if (next.length === list.length) return;
  setState({ highlights: { ...state.highlights, [bookId]: next } });
}

export function clearHighlights(bookId) {
  setState({ highlights: { ...state.highlights, [bookId]: [] } });
}

export function openBook(bookId) {
  const recent = [bookId, ...state.recent.filter((id) => id !== bookId)].slice(0, 50);
  setState({ currentBookId: bookId, recent, view: 'reader' });
}

export function closeBook() {
  setState({ currentBookId: null, view: state.returnView || 'books' });
}

/** Which screen to show when the reader closes. */
export function openBookFrom(bookId, fromView) {
  const recent = [bookId, ...state.recent.filter((id) => id !== bookId)].slice(0, 50);
  setState({ currentBookId: bookId, recent, returnView: fromView, view: 'reader' });
}

export function saveProgress(bookId, patch) {
  const prev = state.progress[bookId] || {};
  const next = { ...prev, ...patch, updatedAt: Date.now() };
  // Clamp percent
  next.percent = Math.min(100, Math.max(0, Number(next.percent) || 0));
  setState({ progress: { ...state.progress, [bookId]: next } });
}

export function markFinished(bookId) {
  saveProgress(bookId, { percent: 100, finished: true });
  toast('סיימת לקרוא את הספר! 🎉', 'success');
}

export function addReadingTime(bookId, seconds) {
  const prev = state.readingStats[bookId] || 0;
  setState({ readingStats: { ...state.readingStats, [bookId]: prev + seconds } });
}

export function addBookmark(bookId, { chapter = 0, scroll = 0, page = 1, label = '' } = {}) {
  const list = state.bookmarks[bookId] || [];
  const id = `bm-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const entry = { id, chapter, scroll, page, label: label || `סימנייה ${list.length + 1}`, createdAt: Date.now() };
  setState({ bookmarks: { ...state.bookmarks, [bookId]: [...list, entry] } });
  toast('הסימנייה נשמרה', 'success');
  return entry;
}

export function removeBookmark(bookId, bookmarkId) {
  const list = (state.bookmarks[bookId] || []).filter((b) => b.id !== bookmarkId);
  setState({ bookmarks: { ...state.bookmarks, [bookId]: list } });
}

/* ------------------------------------------------------------------ */
/* Derived helpers                                                     */
/* ------------------------------------------------------------------ */

/**
 * The library screen asks for this on every render; the result only changes when
 * one of its inputs does, so the filter + sort (O(n log n)) runs once per change
 * instead of once per repaint.
 */
let filterCache = null;

export function filteredBooks(queryOverride) {
  const { books, sort, favorites, view } = state;
  const query = queryOverride === undefined ? state.query : queryOverride;
  const key = `${query}\u0000${view}\u0000${sort.key}\u0000${sort.dir}`;
  if (
    filterCache
    && filterCache.books === books
    && filterCache.favorites === favorites
    && filterCache.progress === state.progress
    && filterCache.key === key
  ) {
    return filterCache.list;
  }
  let list = [...books];
  if (view === 'favorites') list = list.filter((b) => favorites.includes(b.id));
  if (query) {
    const q = query;
    list = list.filter((b) => matchesQuery(bookHaystack(b), q));
  }
  const dir = sort.dir === 'desc' ? -1 : 1;
  list.sort((a, b) => {
    let cmp = 0;
    switch (sort.key) {
      case 'title': cmp = collate(a.title, b.title); break;
      case 'author': cmp = collate(a.author, b.author) || collate(a.title, b.title); break;
      case 'format': cmp = collate(a.format, b.format) || collate(a.title, b.title); break;
      case 'size': cmp = (a.size || 0) - (b.size || 0); break;
      case 'added': cmp = (a.addedAt || 0) - (b.addedAt || 0); break;
      case 'progress': {
        const pa = state.progress[a.id]?.percent || 0;
        const pb = state.progress[b.id]?.percent || 0;
        cmp = pa - pb;
        break;
      }
      default: cmp = collate(a.title, b.title);
    }
    return cmp * dir;
  });
  filterCache = { books, favorites, progress: state.progress, key, list };
  return list;
}

export function authorsList() {
  const map = new Map();
  for (const book of state.books) {
    const author = book.author || 'מחבר לא ידוע';
    if (!map.has(author)) map.set(author, []);
    map.get(author).push(book);
  }
  return [...map.entries()]
    .map(([author, books]) => ({ author, books, count: books.length }))
    .sort((a, b) => collate(a.author, b.author));
}

/* ------------------------------------------------------------------ */
/* Genres / styles                                                     */
/* ------------------------------------------------------------------ */

/** A book with its metadata genres plus the ones added by hand. */
export function withGenres(book, custom = state.customGenres) {
  if (!book) return null;
  const manual = custom[book.id] || [];
  if (!manual.length) return book;
  return { ...book, genres: bookGenres({ genres: [...(book.genres || []), ...manual] }) };
}

/** Genre shelves of the whole library. */
export function genresOfLibrary(books = state.books) {
  return genresList(books.map((b) => withGenres(b)));
}

/** Books of one genre, with the manual genres taken into account. */
export function booksInGenre(genre, books = state.books) {
  return booksOfGenre(books.map((b) => withGenres(b)), genre);
}

/** Add genres to a book by hand (they are kept separately from the file). */
export function addBookGenres(bookId, input) {
  const book = state.books.find((b) => b.id === bookId);
  if (!book) return [];
  const added = parseGenreInput(input);
  if (!added.length) return [];
  const fromFile = bookGenres(book);
  const manual = bookGenres({ genres: [...(state.customGenres[bookId] || []), ...added] })
    .filter((g) => !fromFile.includes(g));
  setState({ customGenres: { ...state.customGenres, [bookId]: manual } });
  toast(`הז'אנר נוסף: ${added.join(', ')}`, 'success');
  return added;
}

export function removeBookGenre(bookId, genre) {
  const manual = (state.customGenres[bookId] || []).filter((g) => g !== genre);
  setState({ customGenres: { ...state.customGenres, [bookId]: manual } });
}

/** One shelf per genre, idempotent: existing shelves are only topped up. */
export function collectionsFromGenres() {
  const shelves = genresOfLibrary();
  if (!shelves.length) return 0;
  const next = [...state.collections];
  let created = 0;
  for (const { genre, books } of shelves) {
    const ids = books.map((b) => b.id);
    const existing = next.find((c) => c.name.trim() === genre);
    if (existing) {
      existing.bookIds = [...new Set([...existing.bookIds, ...ids])];
      continue;
    }
    next.push({
      id: `col-${genre.length}-${Math.random().toString(36).slice(2, 8)}`,
      name: genre,
      bookIds: ids,
      createdAt: Date.now(),
    });
    created += 1;
  }
  setState({ collections: next });
  toast(created ? `נוצרו ${created} מדפים לפי ז'אנר` : 'המדפים כבר מעודכנים לפי הז\'אנרים', created ? 'success' : 'info');
  return created;
}

export function formatsList() {
  const map = new Map();
  for (const book of state.books) {
    const f = book.format || 'OTHER';
    if (!map.has(f)) map.set(f, []);
    map.get(f).push(book);
  }
  return [...map.entries()]
    .map(([format, books]) => ({ format, books, count: books.length }))
    .sort((a, b) => b.count - a.count);
}

export function toReadBooks() {
  return state.toRead.map((id) => bookById(id)).filter(Boolean);
}

export function haveReadBooks() {
  return state.books
    .filter((b) => {
      const p = state.progress[b.id];
      return p && (p.finished || p.percent >= 100);
    })
    .sort((a, b) => (state.progress[b.id]?.updatedAt || 0) - (state.progress[a.id]?.updatedAt || 0));
}

export function continuingBooks() {
  return [...state.books]
    .filter((b) => {
      const p = state.progress[b.id];
      return p && p.percent > 0 && p.percent < 100;
    })
    .sort((a, b) => (state.progress[b.id]?.updatedAt || 0) - (state.progress[a.id]?.updatedAt || 0));
}

export function continueReading() {
  const { recent, progress, books } = state;
  return recent
    .map((id) => ({ book: bookById(id), progress: progress[id] }))
    .filter((x) => x.book && x.progress && x.progress.percent > 0 && x.progress.percent < 100)
    .slice(0, 12);
}

export function totalReadingTime() {
  return Object.values(state.readingStats).reduce((sum, s) => sum + (Number(s) || 0), 0);
}

export function finishedCount() {
  return Object.values(state.progress).filter((p) => p.finished || p.percent >= 100).length;
}

export { normalize };
