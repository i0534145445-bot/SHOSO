/**
 * The book's own typography.
 *
 * An EPUB describes its look in CSS – a word larger than its sentence, italics,
 * centred poetry, a chapter number in 3em, an embedded font. We used to throw
 * all of it away (the chapter documents were stripped of their <style> and the
 * reader chose one font for everything), so every book looked like the same
 * wall of text.
 *
 * This keeps the parts that carry meaning and nothing else: typographic
 * declarations only, every selector scoped under `.book-chapter`, and every
 * `url()` replaced by a blob URL of a file that really is inside the book.
 */

/** Properties worth keeping from a book's CSS. */
const KEEP = /^(font-size|font-weight|font-style|font-variant|font-variant-caps|text-align|text-decoration|text-decoration-line|text-transform|letter-spacing|word-spacing|vertical-align|line-height|text-indent|white-space|margin-(top|bottom))$/i;

/** @font-face descriptors we keep (src is rewritten to a blob: URL). */
const KEEP_FACE = /^(font-family|font-style|font-weight|font-stretch|unicode-range|font-display|src)$/i;

const MAX_CSS = 180_000;

const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');

/** `.x, p.y` -> `.book-chapter .x, .book-chapter p.y`; document-level selectors are dropped. */
export function scopeSelector(selector) {
  return selector
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part && !/^(:root|html|body)\b/i.test(part) && !part.startsWith('@'))
    .map((part) => (part === '*' ? '.book-chapter *' : `.book-chapter ${part}`))
    .join(', ');
}

function keepDeclarations(body, allow) {
  return body
    .split(';')
    .map((decl) => decl.trim())
    .filter(Boolean)
    .filter((decl) => {
      const name = decl.slice(0, decl.indexOf(':')).trim();
      if (!name || !allow.test(name)) return false;
      // never let a book style pull in a remote resource
      return !/(expression|javascript:|behavior:)/i.test(decl);
    })
    .join('; ');
}

/**
 * @param {string[]} sources  raw CSS text of every stylesheet in the book
 * @param {(url: string, cssPath: string) => string|null} resolveFont  url -> blob URL
 * @returns {{ css: string, fontFaces: number }}
 */
export function extractBookStyles(sources, resolveFont) {
  const out = [];
  let fontFaces = 0;
  let size = 0;

  for (const entry of sources) {
    const raw = typeof entry === 'string' ? entry : entry?.text;
    if (!raw) continue;
    const cssPath = (typeof entry === 'string' ? '' : entry.path) || '';
    const css = stripComments(raw);

    // @font-face first – its descriptors are not normal declarations
    const faceRe = /@font-face\s*\{([^}]*)\}/gi;
    let face = faceRe.exec(css);
    while (face) {
      const body = face[1];
      const kept = body
        .split(';')
        .map((decl) => decl.trim())
        .filter(Boolean)
        .map((decl) => {
          const idx = decl.indexOf(':');
          if (idx < 0) return null;
          const name = decl.slice(0, idx).trim();
          let value = decl.slice(idx + 1).trim();
          if (!KEEP_FACE.test(name)) return null;
          if (name.toLowerCase() === 'src') {
            // only local faces that we could resolve inside the archive
            const match = /url\(\s*(['"]?)([^)'"]+)\1\s*\)/i.exec(value);
            if (!match) return null;
            const resolved = resolveFont ? resolveFont(match[2], cssPath) : null;
            if (!resolved) return null;
            const formatMatch = /format\(\s*['"]?([^)'"]+)/i.exec(value);
            value = `url("${resolved}")${formatMatch ? ` format("${formatMatch[1]}")` : ''}`;
          }
          return `${name}: ${value}`;
        })
        .filter(Boolean)
        .join('; ');
      if (kept && /font-family/i.test(kept)) {
        out.push(`@font-face { ${kept} }`);
        fontFaces += 1;
        size += kept.length + 16;
      }
      face = faceRe.exec(css);
    }

    // ordinary rules
    const ruleRe = /([^{}]+)\{([^{}]*)\}/g;
    let rule = ruleRe.exec(css);
    while (rule) {
      const selector = rule[1].trim();
      if (selector.startsWith('@')) { rule = ruleRe.exec(css); continue; }
      const body = keepDeclarations(rule[2], KEEP);
      if (body) {
        const scoped = scopeSelector(selector);
        if (scoped) {
          const block = `${scoped} { ${body} }`;
          out.push(block);
          size += block.length;
          if (size > MAX_CSS) return { css: out.join('\n'), fontFaces };
        }
      }
      rule = ruleRe.exec(css);
    }
  }

  return { css: out.join('\n'), fontFaces };
}
