import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, fireEvent, act } from '@testing-library/react';
import React from 'react';
import { readFileSync } from 'node:fs';

const bridge = vi.hoisted(() => ({ resetData: vi.fn(async () => true) }));
vi.mock('../src/lib/platform.js', async (orig) => {
  const mod = await orig();
  return { ...mod, isDesktop: true, resetAppData: bridge.resetData };
});

import App from '../src/components/App.jsx';
import {
  bootstrap, getState, setState, resetApp, RESET_SCOPES,
} from '../src/lib/store.js';

const books = [
  { id: 'b1', title: 'א', path: 'C:/books/a.epub', format: 'epub', author: 'x', added: 1 },
  { id: 'b2', title: 'ב', path: 'C:/books/b.pdf', format: 'pdf', author: 'y', added: 2 },
];

const seedLibrary = () => setState({
  books: [...books],
  progress: { b1: { percent: 42, page: 7 } },
  bookmarks: { b1: [{ id: 'm1', percent: 40 }] },
  highlights: { b1: [{ id: 'h1', text: 'ציטוט', percent: 30 }] },
  favorites: ['b1'],
  toRead: ['b2'],
  folders: [{ id: 'f1', name: 'מדף' }],
  collections: { f1: ['b1'] },
  readingStats: { '2026-01-01': 12 },
  recent: ['b1'],
  trash: [],
  currentBookId: 'b1',
  view: 'library',
});

const seedSettings = () => setState({
  theme: getState().theme === 'light' ? 'dark' : 'light',
  accent: '#ff0099',
  layout: 'grid',
  sort: 'title',
  reader: { ...getState().reader, fontSize: 27, fontFamily: 'rubik', margins: 90, lineHeight: 2.1 },
});

describe('reset scopes', () => {
  beforeEach(async () => {
    localStorage.clear();
    await bootstrap();
  });

  it('offers exactly the three documented scopes', () => {
    expect(RESET_SCOPES).toEqual(['settings', 'library', 'all']);
  });

  it('settings: reader card + look return to defaults, the library is untouched', async () => {
    await bootstrap();
    seedLibrary();
    seedSettings();
    const before = getState();

    await act(async () => { await resetApp('settings'); });
    const after = getState();

    expect(after.theme).toBe('dark');
    expect(after.accent).not.toBe('#ff0099');
    expect(after.layout).not.toBe('grid');
    expect(after.reader.fontSize).not.toBe(27);
    expect(after.reader.fontFamily).not.toBe('rubik');
    expect(after.reader.margins).toBe(48);

    expect(after.books.map((b) => b.id)).toEqual(['b1', 'b2']);
    expect(after.progress.b1.percent).toBe(42);
    expect(after.bookmarks.b1).toHaveLength(1);
    expect(after.highlights.b1).toHaveLength(1);
    expect(after.favorites).toEqual(['b1']);
    expect(after.folders).toHaveLength(1);
    expect(after.readingStats).toEqual(before.readingStats);
    // nothing is deleted from disk by a settings reset
    expect(bridge.resetData).not.toHaveBeenCalled();
  });

  it('library: the app forgets every book, settings survive', async () => {
    seedLibrary();
    seedSettings();
    const reader = { ...getState().reader };
    const theme = getState().theme;

    await act(async () => { await resetApp('library'); });
    const after = getState();

    expect(after.books).toEqual([]);
    expect(after.progress).toEqual({});
    expect(after.bookmarks).toEqual({});
    expect(after.highlights).toEqual({});
    expect(after.favorites).toEqual([]);
    expect(after.toRead).toEqual([]);
    expect(after.folders).toEqual([]);
    expect(after.collections).toEqual([]);
    expect(after.readingStats).toEqual({});
    expect(after.currentBookId).toBeNull();
    expect(after.view).toBe('home');

    expect(after.reader).toEqual(reader);
    expect(after.theme).toBe(theme);
    expect(after.accent).toBe('#ff0099');
    expect(bridge.resetData).not.toHaveBeenCalled();
  });

  it('all: library + settings + user fonts, and the app data folder is handed to the bridge', async () => {
    seedLibrary();
    seedSettings();
    setState({ customFonts: [{ name: 'My Font', file: 'a.ttf', path: 'C:/f/a.ttf' }] });

    await act(async () => { await resetApp('all'); });
    const after = getState();

    expect(after.books).toEqual([]);
    expect(after.progress).toEqual({});
    expect(after.reader.fontFamily).toBe('book');
    expect(after.theme).toBe('dark');
    expect(after.customFonts).toEqual([]);
    expect(bridge.resetData).toHaveBeenCalledTimes(1);
    expect(bridge.resetData.mock.calls[0][0]).toEqual({ fonts: true });
  });

  it('writes the reset state to storage so a reload stays empty', async () => {
    seedLibrary();
    await act(async () => { await resetApp('library'); });

    const raw = JSON.parse(localStorage.getItem('shoso.books.state.v1'));
    expect(raw.progress).toEqual({});
    expect(raw.favorites).toEqual([]);
    expect(raw.view).toBe('home');
    // the browser preview must not re-seed its demo books after a reset
    expect(localStorage.getItem('shoso:no-demo')).toBe('1');
  });
});

describe('settings UI', () => {
  beforeEach(async () => {
    localStorage.clear();
    bridge.resetData.mockClear();
    await bootstrap();
  });

  it('the full reset needs the word איפוס before the red button unlocks', async () => {
    seedLibrary();
    setState({ view: 'settings' });
    const { container, getByText, queryByText } = render(<App />);

    fireEvent.click(container.querySelectorAll('.settings-row-btn')[1]);
    const confirm = container.querySelector('.reset-actions .btn.danger');
    expect(confirm.textContent).toBe('אפס את האפליקציה');
    expect(confirm.disabled).toBe(true);
    expect(container.querySelector('.reset-modal')).toBeTruthy();

    const input = container.querySelector('.reset-confirm-input');
    fireEvent.change(input, { target: { value: 'איפוס' } });
    expect(confirm.disabled).toBe(false);

    await act(async () => { fireEvent.click(confirm); });
    expect(getState().books).toEqual([]);
    expect(container.querySelector('.reset-modal')).toBeNull();
  });

  it('cancel keeps everything', async () => {
    seedLibrary();
    setState({ view: 'settings' });
    const { container, getByText, queryByText } = render(<App />);

    fireEvent.click(container.querySelectorAll('.settings-row-btn')[1]);
    fireEvent.click(container.querySelector('.reset-actions .btn.ghost'));
    expect(container.querySelector('.reset-modal')).toBeNull();
    expect(getState().books).toHaveLength(2);
    expect(bridge.resetData).not.toHaveBeenCalled();
  });

  it('settings reset has no typing gate and leaves the books alone', async () => {
    seedLibrary();
    setState({ view: 'settings' });
    const { container } = render(<App />);

    fireEvent.click(container.querySelectorAll('.settings-row-btn')[0]);
    const confirm = container.querySelector('.reset-actions .btn.danger');
    expect(confirm.textContent).toBe('אפס את ההגדרות');
    expect(confirm.disabled).toBe(false);
    expect(container.querySelector('.reset-confirm-input')).toBeNull();
    await act(async () => { fireEvent.click(confirm); });
    expect(getState().books).toHaveLength(2);
    expect(getState().progress.b1.percent).toBe(42);
  });

  it('the view really wires the store (source guard)', () => {
    const src = readFileSync(process.cwd() + '/src/views/SettingsView.jsx', 'utf8');
    expect(src).toMatch(/resetApp,|\bresetApp\b/);
    expect(src).toContain("await resetApp(scope)");
    expect(src).toContain('reset-modal');
  });
});
