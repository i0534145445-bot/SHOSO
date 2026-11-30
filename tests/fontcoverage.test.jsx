import { describe, it, expect } from 'vitest';
import { analyzeFont, coverageLabel } from '../src/lib/fontcoverage.js';

/**
 * A font file is the only way to know what it can draw. These tests build tiny
 * but real TrueType files (sfnt + format-4 cmap) and check the answers: Hebrew
 * letters with niqqud, Hebrew without, and a Latin-only face – the case that
 * made every font choice look identical.
 */

const buildFont = (codepoints) => {
  // one format-4 segment per run of consecutive codepoints + the 0xFFFF sentinel
  const runs = [];
  const sorted = [...codepoints].sort((a, b) => a - b);
  for (const code of sorted) {
    const last = runs[runs.length - 1];
    if (last && code === last[1] + 1) last[1] = code;
    else runs.push([code, code]);
  }
  const segments = [...runs, [0xffff, 0xffff]];
  const segCount = segments.length;
  const endCodes = segments.map(([, end]) => end);
  const startCodes = segments.map(([start]) => start);
  const deltas = runs.map(([start]) => (1 - start) & 0xffff).concat([1]);
  const rangeOffsets = new Array(segCount).fill(0);

  const sub = new DataView(new ArrayBuffer(16 + segCount * 8));
  sub.setUint16(0, 4);
  sub.setUint16(2, 16 + segCount * 8);
  sub.setUint16(4, 0);
  sub.setUint16(6, segCount * 2);
  sub.setUint16(8, 0);
  sub.setUint16(10, 0);
  sub.setUint16(12, 0);
  endCodes.forEach((v, i) => sub.setUint16(14 + i * 2, v));
  sub.setUint16(14 + segCount * 2, 0);
  startCodes.forEach((v, i) => sub.setUint16(16 + segCount * 2 + i * 2, v));
  deltas.forEach((v, i) => sub.setUint16(16 + segCount * 4 + i * 2, v));
  rangeOffsets.forEach((v, i) => sub.setUint16(16 + segCount * 6 + i * 2, v));

  const subBytes = new Uint8Array(sub.buffer);
  const cmap = new Uint8Array(12 + subBytes.length);
  const cv = new DataView(cmap.buffer);
  cv.setUint16(0, 0);
  cv.setUint16(2, 1);
  cv.setUint16(4, 3);
  cv.setUint16(6, 1);
  cv.setUint32(8, 12);
  cmap.set(subBytes, 12);

  const cmapOffset = 12 + 16;
  const total = cmapOffset + cmap.length;
  const bytes = new Uint8Array(total);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0x00010000); // sfntVersion
  view.setUint16(4, 1); // numTables
  const rec = 12;
  'cmap'.split('').forEach((ch, i) => view.setUint8(rec + i, ch.charCodeAt(0)));
  view.setUint32(rec + 8, cmapOffset);
  view.setUint32(rec + 12, cmap.length);
  bytes.set(cmap, cmapOffset);
  return bytes;
};

const HEBREW = [0x05d0, 0x05d1, 0x05dc, 0x05de, 0x05e8, 0x05ea];
const NIQOUD = [0x05b0, 0x05b4, 0x05b7, 0x05b8, 0x05b9, 0x05bc, 0x05c1];

describe('font coverage', () => {
  it('recognises a Hebrew face that carries niqqud', async () => {
    const coverage = await analyzeFont(buildFont([0x61, 0x41, ...HEBREW, ...NIQOUD]));
    expect(coverage).toMatchObject({ ok: true, latin: true, hebrew: true, niqqud: true });
    expect(coverageLabel(coverage)).toBe('עברית + ניקוד');
  });

  it('recognises Hebrew without niqqud', async () => {
    const coverage = await analyzeFont(buildFont([...HEBREW, ...NIQOUD.slice(0, 2)]));
    expect(coverage.hebrew).toBe(true);
    expect(coverage.niqqud).toBe(false);
    expect(coverageLabel(coverage)).toBe('עברית');
  });

  it('recognises a Latin-only face', async () => {
    const coverage = await analyzeFont(buildFont([0x41, 0x61, 0x7a]));
    expect(coverage).toMatchObject({ ok: true, latin: true, hebrew: false, niqqud: false });
    expect(coverageLabel(coverage)).toBe('לטינית');
  });

  it('never throws on bytes that are not a font', async () => {
    expect((await analyzeFont(new Uint8Array([1, 2, 3, 4]))).ok).toBe(false);
    expect(coverageLabel({ ok: false })).toBe('');
  });
});
