import { describe, it, expect } from 'vitest';
import {
  parseTxt, parseFb2, parseHtml, parseMarkdown, parseEpub,
  splitTextChapters, searchChapters, markdownToHtml, countWords,
  extOf, isSupported,
} from '../src/lib/parsers.js';
import { createDemoBooks } from '../src/lib/demo.js';
import JSZip from 'jszip';
import { detectDirection, bookHaystack, matchesQuery, stripNiqqud } from '../src/lib/format.js';

const enc = (s) => new TextEncoder().encode(s).buffer;

describe('format helpers', () => {
  it('detects RTL vs LTR', () => {
    expect(detectDirection('שלום עולם זה טקסט בעברית')).toBe('rtl');
    expect(detectDirection('Hello world this is English text')).toBe('ltr');
  });

  it('matches Hebrew queries with and without niqqud', () => {
    const haystack = bookHaystack({ title: 'שָׁלוֹם עולם', author: 'דוד', format: 'EPUB', fileName: 'a.epub', language: 'he' });
    expect(matchesQuery(haystack, 'שלום')).toBe(true);
    expect(matchesQuery(haystack, 'עולם דוד')).toBe(true);
    expect(matchesQuery(haystack, 'לא קיים')).toBe(false);
    expect(stripNiqqud('שָׁלוֹם')).toBe('שלום');
  });

  it('detects extensions', () => {
    expect(extOf('book.EPUB')).toBe('.epub');
    expect(isSupported('a.pdf')).toBe(true);
    expect(isSupported('a.mobi')).toBe(false);
  });
});

describe('TXT parsing', () => {
  it('splits chapters on headings', () => {
    const text = 'הספר שלי\n\nפרק 1\nטקסט ראשון כאן.\n\nפרק 2\nטקסט שני כאן.';
    const chapters = splitTextChapters(text);
    expect(chapters.length).toBeGreaterThanOrEqual(2);
    const all = chapters.map((c) => c.html).join(' ');
    expect(all).toContain('טקסט ראשון');
    expect(all).toContain('טקסט שני');
  });

  it('parses a full TXT book', () => {
    const result = parseTxt(enc('Chapter 1\nHello world.\n\nChapter 2\nGoodbye world.'));
    expect(result.format).toBe('TXT');
    expect(result.chapters.length).toBeGreaterThanOrEqual(2);
    expect(result.wordCount).toBeGreaterThan(0);
    expect(result.toc.length).toBe(result.chapters.length);
  });
});

describe('HTML / Markdown parsing', () => {
  it('splits HTML on h1/h2', () => {
    const result = parseHtml(enc('<html><body><h1>פרק א</h1><p>טקסט</p><h2>פרק ב</h2><p>עוד</p></body></html>'));
    expect(result.format).toBe('HTML');
    expect(result.chapters.length).toBe(2);
    expect(result.chapters[0].title).toContain('פרק א');
  });

  it('converts markdown to HTML', () => {
    const html = markdownToHtml('# כותרת\n\nטקסט עם **הדגשה**');
    expect(html).toContain('<h1>');
    expect(html).toContain('<strong>');
  });

  it('parses markdown books', () => {
    const result = parseMarkdown(enc('# פרק 1\n\nשלום עולם'));
    expect(result.format).toBe('MD');
    expect(result.chapters.length).toBeGreaterThanOrEqual(1);
  });
});

describe('FB2 parsing', () => {
  it('extracts title, author and sections', () => {
    const fb2 = `<?xml version="1.0"?><FictionBook><description><title-info><book-title>ספר בדיקה</book-title><author><first-name>דוד</first-name><last-name>כהן</last-name></author><lang>he</lang></title-info></description><body><section><title><p>פרק 1</p></title><p>טקסט ראשון</p></section><section><title><p>פרק 2</p></title><p>טקסט שני</p></section></body></FictionBook>`;
    const result = parseFb2(enc(fb2));
    expect(result.title).toBe('ספר בדיקה');
    expect(result.author).toBe('דוד כהן');
    expect(result.chapters.length).toBe(2);
    expect(result.direction).toBe('rtl');
  });

  it('keeps FB2 pictures: the cover <binary> becomes a data URL', () => {
    const jpeg = 'data:image/jpeg;base64,' + Buffer.from('cover-bytes').toString('base64');
    const fb2 = `<?xml version="1.0"?><FictionBook><description><title-info><book-title>עם תמונה</book-title></title-info></description><body><section><title><p>פרק 1</p></title><image l:href="#cover.jpg"/><p>טקסט</p></section></body><binary id="cover.jpg" content-type="image/jpeg">${jpeg.slice(23)}</binary></FictionBook>`;
    const result = parseFb2(enc(fb2));
    expect(result.chapters[0].html).toContain('data:image/jpeg;base64,');
  });
});

describe('EPUB parsing (demo book)', () => {
  it('parses the generated demo EPUB with chapters and TOC', async () => {
    const books = await createDemoBooks();
    const epub = books.find((b) => b.format === 'EPUB');
    expect(epub).toBeTruthy();
    const result = await parseEpub(epub._buffer);
    expect(result.title).toBe('הספר הישן');
    expect(result.author).toBe('מרים לוי');
    expect(result.chapters.length).toBe(3);
    expect(result.chapters[0].html).toContain('מרים');
    expect(result.toc.length).toBeGreaterThanOrEqual(3);
    expect(result.direction).toBe('rtl');
  });

  it('keeps the book\'s own typography and its embedded font', async () => {
    const zip = new JSZip();
    zip.file('mimetype', 'application/epub+zip');
    zip.file('META-INF/container.xml', `<?xml version="1.0"?><container><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`);
    zip.file('OEBPS/content.opf', `<?xml version="1.0"?><package><metadata><dc:title xmlns:dc="http://purl.org/dc/elements/1.1/">ספר עם עיצוב</dc:title></metadata><manifest><item id="css" href="style.css" media-type="text/css"/><item id="font" href="fonts/My.ttf" media-type="font/ttf"/><item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="ch1"/></spine></package>`);
    zip.file('OEBPS/style.css', `@font-face { font-family: "My Book"; src: url("fonts/My.ttf") format("truetype"); }
      p.lead { font-size: 1.6em; color: red; }
      .drop { float: left; font-size: 3em; }
      body { font-size: 999px; }`);
    zip.file('OEBPS/fonts/My.ttf', 'fake-font-bytes');
    zip.file('OEBPS/ch1.xhtml', `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><body><h1>פרק</h1><p class="lead">מילה <span class="drop">גדולה</span> ומילה קטנה</p></body></html>`);
    const buffer = await zip.generateAsync({ type: 'arraybuffer' });
    const result = await parseEpub(buffer);
    expect(result.bookCss).toContain('@font-face');
    expect(result.bookCss).toContain('font-family: "My Book"');
    expect(result.bookCss).toContain('src: url("blob:');
    expect(result.bookCss).toContain('.book-chapter p.lead');
    expect(result.bookCss).toContain('font-size: 1.6em');
    // a colour from the file must not fight the reader's theme
    expect(result.bookCss).not.toContain('color: red');
    // and a whole-document rule is never applied
    expect(result.bookCss).not.toContain('999px');
    expect(result.bookFonts).toBe(1);
  });

  it('creates the demo library with a real EPUB, FB2 and several text books', async () => {
    const books = await createDemoBooks();
    expect(books.length).toBeGreaterThanOrEqual(3);
    const formats = new Set(books.map((b) => b.format));
    expect(formats.has('EPUB')).toBe(true);
    expect(formats.has('FB2')).toBe(true);
    expect(formats.has('TXT')).toBe(true);
    // every demo book carries a readable buffer
    books.forEach((b) => expect(b.size).toBeGreaterThan(0));
  });

  it('rewrites the SVG cover page so the image at the top of the book loads', async () => {
    const zip = new JSZip();
    zip.file('mimetype', 'application/epub+zip');
    zip.file('META-INF/container.xml', `<?xml version="1.0"?><container><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`);
    zip.file('OEBPS/content.opf', `<?xml version="1.0"?><package><metadata><dc:title xmlns:dc="http://purl.org/dc/elements/1.1/">ספר עם תמונה</dc:title></metadata><manifest><item id="cover" href="cover.xhtml" media-type="application/xhtml+xml"/><item id="art" href="Images/cover.jpg" media-type="image/jpeg"/><item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="cover"/><itemref idref="ch1"/></spine></package>`);
    zip.file('OEBPS/cover.xhtml', `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><body><svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><image xlink:href="../Images/cover.jpg"/></svg></body></html>`);
    zip.file('OEBPS/ch1.xhtml', `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><body><h1>פרק</h1><p>טקסט</p></body></html>`);
    zip.file('OEBPS/Images/cover.jpg', 'fake-jpeg-bytes');
    const buffer = await zip.generateAsync({ type: 'arraybuffer' });
    const result = await parseEpub(buffer);
    expect(result.chapters[0].html).toContain('<image');
    expect(result.chapters[0].html).not.toContain('../Images/cover.jpg');
  });
});

describe('search in book', () => {
  it('finds text across chapters', () => {
    const chapters = [
      { id: 'ch-0', title: 'פרק 1', html: '<p>החתול ישב על הגג</p>' },
      { id: 'ch-1', title: 'פרק 2', html: '<p>הכלב רץ בפארק</p>' },
    ];
    const results = searchChapters(chapters, 'החתול');
    expect(results).toHaveLength(1);
    expect(results[0].chapterIndex).toBe(0);
    expect(results[0].snippet).toContain('החתול');
  });

  it('counts words', () => {
    expect(countWords('שלום עולם hello')).toBe(3);
  });
});
