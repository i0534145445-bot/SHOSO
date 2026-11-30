import React from 'react';
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup } from '@testing-library/react';
import RandomView from '../src/views/RandomView.jsx';
import { bootstrap, setState, getState } from '../src/lib/store.js';
import { createDemoBooks } from '../src/lib/demo.js';
import { shuffledIds } from '../src/lib/random.js';

/**
 * The random card deals the library one book at a time: the cover, the book's
 * own annotation, and a decision — drag right saves it to "לקריאה", drag left
 * moves on. Nothing may repeat inside one deck.
 */

let demo;

beforeAll(async () => {
  await bootstrap();
  demo = await createDemoBooks();
});

beforeEach(() => {
  setState({
    books: demo,
    trash: [],
    toRead: [],
    favorites: [],
    progress: {},
    query: '',
    view: 'random',
  });
});

afterEach(() => cleanup());

const front = () => document.querySelector('.random-card.front');
const pointer = (node, type, clientX) => {
  fireEvent(node, new MouseEvent(type, {
    bubbles: true, cancelable: true, clientX, clientY: 10, button: 0, pointerId: 1,
  }));
};

describe('shuffledIds', () => {
  it('keeps every id exactly once', () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
    const out = shuffledIds(ids, 42);
    expect([...out].sort()).toEqual([...ids].sort());
    expect(out).not.toEqual(ids);
  });

  it('is stable for the same seed and different for another one', () => {
    const ids = Array.from({ length: 20 }, (_, i) => `id-${i}`);
    expect(shuffledIds(ids, 7)).toEqual(shuffledIds(ids, 7));
    expect(shuffledIds(ids, 7)).not.toEqual(shuffledIds(ids, 8));
  });

  it('does not touch the input array', () => {
    const ids = ['a', 'b', 'c'];
    shuffledIds(ids, 3);
    expect(ids).toEqual(['a', 'b', 'c']);
  });
});

describe('RandomView', () => {
  it('shows one book as a card, with its cover and its own description', async () => {
    render(<RandomView />);
    const card = await waitFor(() => {
      const el = document.querySelector('.random-card.front');
      expect(el).toBeTruthy();
      return el;
    });
    expect(card.querySelector('.cover')).toBeTruthy();
    expect(card.querySelector('.random-title').textContent.trim().length).toBeGreaterThan(0);
    expect(card.querySelectorAll('.random-chip').length).toBeGreaterThan(0);

    // The demo EPUB carries a dc:description — the card has to show it, not a
    // blank line, because the whole point is choosing by the book's blurb.
    await waitFor(() => {
      const desc = card.querySelector('.random-desc');
      expect(desc).toBeTruthy();
      expect(desc.textContent.length).toBeGreaterThan(40);
      expect(desc.className).not.toContain('empty');
    }, { timeout: 8000 });
  });

  it('deals the next book when the card is skipped', async () => {
    render(<RandomView />);
    await waitFor(() => expect(front()).toBeTruthy());
    const first = front().querySelector('.random-title').textContent;
    const total = getState().books.length;
    expect(document.querySelector('.random-foot').textContent).toContain(`מתוך ${total}`);

    fireEvent.click(screen.getByTitle('דלג (חץ שמאלה)'));
    await waitFor(() => {
      expect(front().querySelector('.random-title').textContent).not.toBe(first);
      expect(document.querySelector('.random-foot').textContent).toContain('כרטיס 2 מתוך');
    }, { timeout: 3000 });
    // skipping is not saving
    expect(getState().toRead).toEqual([]);
  });

  it('saves the book to "לקריאה" when the card is dragged right', async () => {
    render(<RandomView />);
    await waitFor(() => expect(front()).toBeTruthy());
    const title = front().querySelector('.random-title').textContent;
    const deck = getState().books;
    const shown = deck.find((b) => b.title === title);
    expect(shown).toBeTruthy();

    pointer(front(), 'pointerdown', 100);
    pointer(front(), 'pointermove', 320);
    pointer(front(), 'pointerup', 320);

    await waitFor(() => {
      expect(getState().toRead).toContain(shown.id);
    }, { timeout: 3000 });
    await waitFor(() => {
      expect(front().querySelector('.random-title').textContent).not.toBe(title);
    }, { timeout: 3000 });
  });

  it('does not save when the drag is too small', async () => {
    render(<RandomView />);
    await waitFor(() => expect(front()).toBeTruthy());
    const title = front().querySelector('.random-title').textContent;
    pointer(front(), 'pointerdown', 100);
    pointer(front(), 'pointermove', 130);
    pointer(front(), 'pointerup', 130);
    await new Promise((resolve) => { setTimeout(resolve, 300); });
    expect(getState().toRead).toEqual([]);
    expect(front().querySelector('.random-title').textContent).toBe(title);
  });

  it('moves on with the left arrow and saves with the right one', async () => {
    render(<RandomView />);
    await waitFor(() => expect(front()).toBeTruthy());
    const first = front().querySelector('.random-title').textContent;
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    await waitFor(() => {
      expect(front().querySelector('.random-title').textContent).not.toBe(first);
    }, { timeout: 3000 });
    const second = front().querySelector('.random-title').textContent;
    const secondBook = getState().books.find((b) => b.title === second);
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    await waitFor(() => expect(getState().toRead).toContain(secondBook.id), { timeout: 3000 });
  });

  it('says so when the whole deck has been dealt', async () => {
    const one = demo[0];
    setState({ books: [one], trash: [], toRead: [], progress: {} });
    render(<RandomView />);
    await waitFor(() => expect(front()).toBeTruthy());
    fireEvent.click(screen.getByTitle('דלג (חץ שמאלה)'));
    await waitFor(() => {
      expect(screen.getByText('עברת על כל הספרייה')).toBeTruthy();
    }, { timeout: 3000 });
    expect(document.querySelector('.random-done-actions').textContent).toContain('ערבב מחדש');
  });

  it('offers the whole library in an empty one', () => {
    setState({ books: [] });
    render(<RandomView />);
    expect(screen.getByText('אין עדיין ספרים לחלק')).toBeTruthy();
  });
});
