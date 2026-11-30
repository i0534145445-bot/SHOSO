/**
 * What can this font actually draw?
 *
 * The two complaints about fonts had one cause: a face that ships Latin only
 * (or Hebrew without niqqud) is silently replaced glyph by glyph by the
 * fallback, so picking another font can look exactly like picking nothing – and
 * niqqud lands in a different face than the letters it belongs to. Reading the
 * font's own `cmap` tells the truth before the reader chooses.
 */

// A handful of real characters decide whether a face is usable for Hebrew:
// the letters a Hebrew book needs, and the niqqud signs most texts carry.
const HEBREW = [0x05d0, 0x05d1, 0x05dc, 0x05de, 0x05e8, 0x05ea]; // א ב ל מ ר ת
const NIQOUD = [0x05b0, 0x05b4, 0x05b7, 0x05b8, 0x05b9, 0x05bc, 0x05c1]; // ְ ִ ַ ָ ֹ ּ ׁ
const LATIN = [0x0041, 0x0061]; // A a

/* ------------------------------------------------------------------ */
/* cmap lookups                                                        */
/* ------------------------------------------------------------------ */

/** Format 4: segments of (endCode, startCode, …glyphIdArray). */
function format4Has(view, base, code) {
  const segCount = view.getUint16(base + 6, false) / 2;
  const endBase = base + 14;
  const startBase = endBase + segCount * 2 + 2;
  const deltaBase = startBase + segCount * 2;
  const rangeBase = deltaBase + segCount * 2;
  for (let i = 0; i < segCount; i += 1) {
    const end = view.getUint16(endBase + i * 2, false);
    if (code > end) continue;
    const start = view.getUint16(startBase + i * 2, false);
    if (code < start) return false;
    const delta = view.getInt16(deltaBase + i * 2, false);
    const rangeOffset = view.getUint16(rangeBase + i * 2, false);
    if (rangeOffset === 0) return ((code + delta) & 0xffff) !== 0;
    const glyphIndex = view.getUint16(rangeBase + i * 2 + rangeOffset + (code - start) * 2, false);
    return glyphIndex !== 0;
  }
  return false;
}

/** Format 12: groups of (startChar, endChar, startGlyph). */
function format12Has(view, base, code) {
  const groups = view.getUint32(base + 12, false);
  const groupBase = base + 16;
  let lo = 0;
  let hi = groups - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const start = view.getUint32(groupBase + mid * 12, false);
    const end = view.getUint32(groupBase + mid * 12 + 4, false);
    if (code < start) hi = mid - 1;
    else if (code > end) lo = mid + 1;
    else return view.getUint32(groupBase + mid * 12 + 8, false) + (code - start) !== 0;
  }
  return false;
}

function cmapHas(view, cmapOffset, code) {
  const count = view.getUint16(cmapOffset + 2, false);
  const candidates = [];
  for (let i = 0; i < count; i += 1) {
    const rec = cmapOffset + 4 + i * 8;
    const platform = view.getUint16(rec, false);
    const encoding = view.getUint16(rec + 2, false);
    const sub = cmapOffset + view.getUint32(rec + 4, false);
    if (sub + 4 > view.byteLength) continue;
    const format = view.getUint16(sub, false);
    // prefer the 32-bit Unicode subtable, then the BMP one
    const rank = (platform === 3 && encoding === 10) ? 0 : format === 12 ? 1 : format === 4 ? 2 : 9;
    if (rank < 9) candidates.push({ rank, sub, format });
  }
  candidates.sort((a, b) => a.rank - b.rank);
  for (const { sub, format } of candidates) {
    try {
      if (format === 4 && format4Has(view, sub, code)) return true;
      if (format === 12 && format12Has(view, sub, code)) return true;
    } catch { /* a broken subtable is not a reason to fail the font */ }
  }
  return false;
}

/* ------------------------------------------------------------------ */
/* container parsing                                                   */
/* ------------------------------------------------------------------ */

/** WOFF keeps its tables zlib-compressed; decompress the cmap on demand. */
async function cmapFromWoff(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const numTables = view.getUint16(12, false);
  for (let i = 0; i < numTables; i += 1) {
    const rec = 44 + i * 20;
    const tag = String.fromCharCode(
      view.getUint8(rec), view.getUint8(rec + 1), view.getUint8(rec + 2), view.getUint8(rec + 3),
    );
    if (tag !== 'cmap') continue;
    const offset = view.getUint32(rec + 4, false);
    const compLength = view.getUint32(rec + 8, false);
    const origLength = view.getUint32(rec + 12, false);
    const slice = bytes.slice(offset, offset + compLength);
    if (compLength === origLength) return slice;
    if (typeof DecompressionStream === 'undefined') return null;
    const stream = new Blob([slice]).stream().pipeThrough(new DecompressionStream('deflate'));
    const plain = new Uint8Array(await new Response(stream).arrayBuffer());
    return plain;
  }
  return null;
}

function sfntCmap(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const numTables = view.getUint16(4, false);
  for (let i = 0; i < numTables; i += 1) {
    const rec = 12 + i * 16;
    const tag = String.fromCharCode(
      view.getUint8(rec), view.getUint8(rec + 1), view.getUint8(rec + 2), view.getUint8(rec + 3),
    );
    if (tag !== 'cmap') continue;
    const offset = view.getUint32(rec + 8, false);
    const length = view.getUint32(rec + 12, false);
    return bytes.slice(offset, offset + length);
  }
  return null;
}

/**
 * @param {ArrayBuffer|Uint8Array} input the font file
 * @returns {Promise<{ok:boolean, latin:boolean, hebrew:boolean, niqqud:boolean}>}
 */
export async function analyzeFont(input) {
  const empty = { ok: false, latin: false, hebrew: false, niqqud: false };
  try {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    if (bytes.byteLength < 12) return empty;
    const signature = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
    let cmap = null;
    if (signature === 'wOFF') cmap = await cmapFromWoff(bytes);
    else if (signature === 'wOF2') return empty; // brotli tables: unknown, not wrong
    else if (signature === 'true' || signature === 'OTTO' || bytes[0] === 0 || signature === 'ttcf') {
      if (signature === 'ttcf') return empty; // a collection: the first face is not decisive
      cmap = sfntCmap(bytes);
    }
    if (!cmap) return empty;
    const view = new DataView(cmap.buffer, cmap.byteOffset, cmap.byteLength);
    const has = (codes) => codes.every((code) => cmapHas(view, 0, code));
    return {
      ok: true,
      latin: has(LATIN),
      hebrew: has(HEBREW),
      niqqud: has(NIQOUD),
    };
  } catch {
    return empty;
  }
}

/** A short, honest label for a font's coverage. */
export function coverageLabel(coverage) {
  if (!coverage || !coverage.ok) return '';
  if (coverage.hebrew && coverage.niqqud) return 'עברית + ניקוד';
  if (coverage.hebrew) return 'עברית';
  if (coverage.latin) return 'לטינית';
  return '';
}
