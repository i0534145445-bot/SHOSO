import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { SHORTCUTS } from '../src/components/ShortcutsDialog.jsx';

/**
 * The shortcuts sheet is a promise. It used to promise chapter navigation on
 * the plain arrows while the code turned pages, so a reader who pressed ← and
 * got a page instead of a chapter concluded the feature had been removed.
 *
 * These tests keep the sheet and the reader code in step.
 */

const read = (rel) => readFileSync(process.cwd() + '/' + rel, 'utf8');
const readerSrc = read('src/components/Reader.jsx');
const dialogSrc = read('src/components/ShortcutsDialog.jsx');

describe('shortcuts sheet', () => {
  it('does not claim chapter jumps on the plain arrows', () => {
    const plainArrow = SHORTCUTS.filter(([keys]) => /בקורא: (← →|→ ←)/.test(keys));
    expect(plainArrow).toHaveLength(0);
    const chapter = SHORTCUTS.filter(([, text]) => text.includes('פרק קודם'));
    expect(chapter.length).toBeGreaterThan(0);
    chapter.forEach(([keys]) => expect(keys).toContain('Ctrl'));
  });

  it('lists the keys the reader really handles', () => {
    const keys = SHORTCUTS.map(([k]) => k).join(' | ');
    ['↑ ↓', 'PgUp / PgDn', 'Space', 'Home / End', 'Ctrl + חץ', 'B', 'T', 'S', 'A', 'F'].forEach((key) => {
      expect(keys).toContain(key);
    });
  });

  it('every listed reader key exists in the reader code', () => {
    // the arrow pair is direction-aware, so both arrows have to be handled
    ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', 'ctrlKey']
      .forEach((key) => expect(readerSrc).toContain(key));
    expect(readerSrc).toContain("e.key === ' '");
    expect(dialogSrc).toContain('בספר אקראי'); // the random card is described too
  });

  it('tells the truth about the progress bar', () => {
    const bar = SHORTCUTS.find(([keys]) => keys.includes('פס ההתקדמות'));
    expect(bar).toBeTruthy();
    expect(bar[1]).toContain('Shift');
    const seek = read('src/components/SeekBar.jsx');
    expect(seek).toContain('shiftKey');
    expect(seek).toContain('stopPropagation');
  });
});
