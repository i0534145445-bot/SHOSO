import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  registerUserFonts, registerUserFontBlob, forgetUserFont, userFontFamily,
} from '../src/lib/userfonts.js';
import {
  getState, setState, fontOptions, removeAppFont, FONT_FAMILIES,
} from '../src/lib/store.js';

/**
 * Every font file has to be its own @font-face: when two files shared a family
 * the reader picked the second one and kept seeing the first, and when the face
 * failed to load every choice looked like the same fallback.
 */

const styleText = () => document.getElementById('shoso-user-fonts')?.textContent || '';

const font = (file, label) => ({ file, label: label || file, path: `/fonts/${file}` });

beforeEach(() => {
  document.getElementById('shoso-user-fonts')?.remove();
});

afterEach(() => {
  vi.restoreAllMocks();
  document.getElementById('shoso-user-fonts')?.remove();
});

describe('userFontFamily', () => {
  it('gives two files with the same letters different families', () => {
    expect(userFontFamily(font('Noto Serif Hebrew.ttf')))
      .not.toBe(userFontFamily(font('Noto-Serif-Hebrew.ttf')));
    expect(userFontFamily(font('a b.ttf'))).not.toBe(userFontFamily(font('a-b.ttf')));
  });

  it('is stable for the same file, so saved settings keep pointing at it', () => {
    expect(userFontFamily(font('Frank.ttf'))).toBe(userFontFamily(font('Frank.ttf')));
  });

  it('stays a plain ASCII CSS identifier', () => {
    expect(userFontFamily(font('גופן חדש.ttf'))).toMatch(/^SHOSO-[A-Za-z0-9-]+$/);
  });
});

describe('registerUserFonts', () => {
  it('writes one @font-face per file and replaces the old rules', () => {
    const a = font('Frank.ttf', 'Frank');
    const b = font('Merriweather.ttf', 'Merriweather');
    registerUserFonts([a, b]);
    const text = styleText();
    expect(text.match(/@font-face/g)).toHaveLength(2);
    expect(text).toContain(userFontFamily(a));
    expect(text).toContain(userFontFamily(b));
    expect(text).toContain('Frank.ttf');

    registerUserFonts([b]);
    expect(styleText().match(/@font-face/g)).toHaveLength(1);
    expect(styleText()).not.toContain(userFontFamily(a));
  });

  it('never writes a format() keyword Chromium would skip', () => {
    // format("ttf")/format("otf") are not valid CSS keywords: the browser then
    // treats the source as unsupported and the face never loads, which is how
    // "I chose another font" ended up showing the same fallback every time.
    registerUserFonts([font('Frank.ttf', 'Frank')]);
    expect(styleText()).not.toMatch(/format\(/);
    expect(styleText()).toMatch(/url\("/);
  });

  it('prefers the same-origin blob URL once the bytes are known', () => {
    const created = [];
    const revoked = [];
    URL.createObjectURL = (blob) => {
      const url = `blob:shoso/${created.length}`;
      created.push({ url, blob });
      return url;
    };
    URL.revokeObjectURL = (url) => revoked.push(url);

    const a = font('Frank.ttf', 'Frank');
    registerUserFonts([a]);
    expect(styleText()).not.toContain('blob:');

    const ok = registerUserFontBlob(a, new Uint8Array([0, 1, 2, 3]));
    expect(ok).toBe(true);
    expect(styleText()).toContain('blob:shoso/0');

    // a second call replaces the face and frees the previous URL
    registerUserFontBlob(a, new Uint8Array([4, 5, 6, 7]));
    expect(styleText()).toContain('blob:shoso/1');
    expect(revoked).toContain('blob:shoso/0');

    forgetUserFont('Frank.ttf');
    expect(revoked).toContain('blob:shoso/1');
    registerUserFonts([a]);
    expect(styleText()).not.toContain('blob:');
  });
});

describe('fontOptions', () => {
  it('uses the registered family for the user font and keeps its coverage', () => {
    const a = font('Frank.ttf', 'Frank');
    const coverage = { ok: true, latin: true, hebrew: true, niqqud: true };
    setState({ customFonts: [{ ...a, coverage }] });
    const option = fontOptions().find((f) => f.id === 'user:Frank.ttf');
    expect(option.value.startsWith(`"${userFontFamily(a)}"`)).toBe(true);
    expect(option.coverage).toEqual(coverage);
    expect(option.custom).toBe(true);
    setState({ customFonts: [] });
  });
});

describe('the bundled faces', () => {
  it('gives every Hebrew-capable font its own first family', () => {
    const hebrew = FONT_FAMILIES.filter((f) => f.coverage?.hebrew);
    expect(hebrew.length).toBeGreaterThanOrEqual(4);
    const firsts = hebrew.map((f) => f.value.split(',')[0].replace(/["']/g, '').trim());
    expect(new Set(firsts).size).toBe(firsts.length);
  });

  it('says plainly which faces have no Hebrew', () => {
    FONT_FAMILIES.filter((f) => f.coverage && !f.coverage.hebrew).forEach((f) => {
      expect(f.label).toContain('לטינית');
    });
  });

  it('offers a family for every bundled face', () => {
    const ids = FONT_FAMILIES.map((f) => f.id);
    ['book', 'frank', 'hebrew-serif', 'david', 'heebo', 'hebrew-sans', 'rubik', 'serif', 'sans', 'mono']
      .forEach((id) => expect(ids).toContain(id));
  });
});

describe('removeAppFont', () => {
  it('falls back to the book font only when the deleted font was in use', async () => {
    setState({
      customFonts: [font('Frank.ttf'), font('Other.ttf')],
      reader: { ...getState().reader, fontFamily: 'user:Frank.ttf' },
    });
    await removeAppFont('Frank.ttf');
    expect(getState().reader.fontFamily).toBe('book');
    expect(getState().customFonts.map((f) => f.file)).toEqual(['Other.ttf']);
  });

  it('leaves the page alone when a font that is not in use is deleted', async () => {
    setState({
      customFonts: [font('Frank.ttf'), font('Other.ttf')],
      reader: { ...getState().reader, fontFamily: 'hebrew-serif' },
    });
    await removeAppFont('Frank.ttf');
    expect(getState().reader.fontFamily).toBe('hebrew-serif');
    expect(getState().customFonts.map((f) => f.file)).toEqual(['Other.ttf']);
    setState({ reader: { ...getState().reader, fontFamily: 'book' } });
  });
});
