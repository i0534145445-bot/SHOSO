import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, fireEvent, screen, cleanup } from '@testing-library/react';
import SeekBar, { fractionAt } from '../src/components/SeekBar.jsx';

/**
 * The progress bar is a scrubber: where a pointer lands has to map to a place in
 * the book, including in a right-to-left reader (the book starts on the right).
 */

afterEach(() => cleanup());

/** jsdom has no PointerEvent that carries coordinates, so drive a MouseEvent. */
const pointer = (node, type, clientX, extra = {}) => {
  fireEvent(node, new MouseEvent(type, {
    bubbles: true, cancelable: true, clientX, button: 0, ...extra,
  }));
};

const stubRect = (node, { left = 0, width = 200, dir = 'rtl' } = {}) => {
  node.getBoundingClientRect = () => ({
    left, right: left + width, width, top: 0, bottom: 3, height: 3, x: left, y: 0, toJSON() {},
  });
  const original = window.getComputedStyle;
  window.getComputedStyle = (el) => (el === node ? { direction: dir } : original(el));
  return () => { window.getComputedStyle = original; };
};

describe('fractionAt', () => {
  it('counts from the right in a right-to-left bar', () => {
    const node = document.createElement('div');
    document.body.appendChild(node);
    const restore = stubRect(node, { left: 0, width: 200, dir: 'rtl' });
    expect(fractionAt(node, 200)).toBeCloseTo(0, 5); // right edge = start
    expect(fractionAt(node, 100)).toBeCloseTo(0.5, 5);
    expect(fractionAt(node, 0)).toBeCloseTo(1, 5); // left edge = end
    restore();
    node.remove();
  });

  it('counts from the left in a left-to-right bar and clamps', () => {
    const node = document.createElement('div');
    document.body.appendChild(node);
    const restore = stubRect(node, { left: 100, width: 100, dir: 'ltr' });
    expect(fractionAt(node, 100)).toBe(0);
    expect(fractionAt(node, 150)).toBeCloseTo(0.5, 5);
    expect(fractionAt(node, 20)).toBe(0);
    expect(fractionAt(node, 400)).toBe(1);
    restore();
    node.remove();
  });

  it('reports nothing when the bar has no width yet', () => {
    const node = document.createElement('div');
    document.body.appendChild(node);
    const restore = stubRect(node, { left: 0, width: 0, dir: 'rtl' });
    expect(fractionAt(node, 20)).toBeNull();
    restore();
    node.remove();
  });
});

describe('SeekBar', () => {
  it('seeks to the pressed spot and keeps seeking while dragging', () => {
    const onSeek = vi.fn();
    render(<SeekBar value={0} onSeek={onSeek} />);
    const bar = screen.getByRole('slider');
    const restore = stubRect(bar, { left: 0, width: 200, dir: 'rtl' });
    pointer(bar, 'pointerdown', 150);
    expect(onSeek).toHaveBeenLastCalledWith(0.25);
    pointer(bar, 'pointermove', 50);
    expect(onSeek).toHaveBeenLastCalledWith(0.75);
    pointer(bar, 'pointerup', 50);
    restore();
  });

  it('draws the chapter ticks and shows where a drag would land', () => {
    const onSeek = vi.fn();
    const ticks = [{ at: 0, label: 'פרק 1' }, { at: 50, label: 'פרק 2' }];
    const labelAt = (f) => (f < 0.5 ? 'פרק 1 · עמוד 2 מתוך 9' : 'פרק 2 · עמוד 6 מתוך 9');
    render(<SeekBar value={10} ticks={ticks} onSeek={onSeek} labelAt={labelAt} />);
    const bar = screen.getByRole('slider');
    expect(bar.querySelectorAll('.seek-tick')).toHaveLength(2);
    const restore = stubRect(bar, { left: 0, width: 200, dir: 'rtl' });
    pointer(bar, 'pointerdown', 20); // 90% through
    expect(screen.getByText('פרק 2 · עמוד 6 מתוך 9')).toBeTruthy();
    pointer(bar, 'pointerup', 20);
    restore();
  });

  it('moves with the arrow keys and reports its value to assistive tech', () => {
    const onSeek = vi.fn();
    render(<SeekBar value={40} onSeek={onSeek} />);
    const bar = screen.getByRole('slider');
    expect(bar.getAttribute('aria-valuenow')).toBe('40');
    fireEvent.keyDown(bar, { key: 'End' });
    expect(onSeek).toHaveBeenLastCalledWith(1);
    fireEvent.keyDown(bar, { key: 'Home' });
    expect(onSeek).toHaveBeenLastCalledWith(0);
    fireEvent.keyDown(bar, { key: 'ArrowLeft' });
    expect(onSeek).toHaveBeenCalledTimes(3);
  });
});
