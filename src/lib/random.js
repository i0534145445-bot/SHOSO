/**
 * Deck shuffling for the random card.
 *
 * A seeded shuffle keeps the order stable while React re-renders and makes the
 * deck reproducible in tests — two books in, both out, never the same one twice.
 */

/** Small, fast, seeded PRNG (mulberry32). */
export function mulberry32(seed) {
  let a = Number(seed) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fisher–Yates over a copy of `ids`. */
export function shuffledIds(ids, seed = 1) {
  const out = [...(ids || [])];
  const random = mulberry32(seed);
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
