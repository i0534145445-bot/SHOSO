/**
 * Real screenshots of SHOSO Books (browser mode = same UI as the EXE).
 * Requires the built app served at http://localhost:4173 (set SCREENSHOT_URL to override).
 *
 * Every PNG below is a genuine capture of the running app — no mockups.
 */
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync, appendFileSync } from 'node:fs';

const OUT = 'screenshots';
mkdirSync(OUT, { recursive: true });

const BASE = process.env.SCREENSHOT_URL || 'http://localhost:4173';
const TRACE = `${OUT}/run.txt`;
writeFileSync(TRACE, `start ${new Date().toISOString()}\n`, 'utf8');
const trace = (msg) => {
  try { appendFileSync(TRACE, `${msg}\n`, 'utf8'); } catch { /* ignore */ }
  console.log(msg);
};
process.on('uncaughtException', (err) => { trace(`uncaught: ${err && err.stack}`); process.exit(1); });
process.on('unhandledRejection', (err) => { trace(`unhandled: ${err && err.stack}`); process.exit(1); });

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();

// A blank window is the worst failure: log what the page itself said.
page.on('pageerror', (err) => trace(`pageerror: ${err.message}`));
page.on('console', (msg) => {
  if (msg.type() === 'error') trace(`console: ${msg.text().split('\n')[0]}`);
});

const shot = async (name) => {
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: false });
  trace(`saved ${name}`);
};

/** Run one capture step; a failure is logged and never aborts the whole run. */
const failures = [];
const step = async (label, fn) => {
  try {
    await fn();
    trace(`ok ${label}`);
  } catch (err) {
    failures.push(label);
    trace(`FAIL ${label} — ${err.message.split('\n')[0]}`);
    // Close any open menu: its invisible backdrop swallows every later click.
    await page.evaluate(() => {
      document.querySelectorAll('div[style*="position: fixed"]').forEach((el) => {
        if (el.getAttribute('style').includes('inset')) {
          el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        }
      });
    }).catch(() => {});
    const state = await page.evaluate(() => ({
      view: document.querySelector('.topbar-title')?.textContent,
      rows: document.querySelectorAll('.book-row').length,
      drawer: Boolean(document.querySelector('.drawer')),
      text: document.body.innerText.slice(0, 240).replace(/\s+/g, ' '),
    })).catch(() => ({}));
    writeFileSync(`${OUT}/99-error.txt`, `step: ${label}\n${err.message}\n${JSON.stringify(state, null, 2)}\n`, 'utf8');
    await page.screenshot({ path: `${OUT}/99-failure.png` }).catch(() => {});
  }
};

/** The reader hides its chrome after a few idle seconds – wiggle the pointer. */
const showUi = async () => {
  await page.mouse.move(720, 420);
  await page.waitForTimeout(250);
};

/** The library is in selection mode? Escape first so the normal bar is back. */
const ensureNoSelection = async () => {
  if (await page.locator('.selection-bar').count()) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
  }
};

const clickTitle = async (title) => {
  await ensureNoSelection();
  const el = page.locator(`[title="${title}"]`).first();
  await el.waitFor({ state: 'visible', timeout: 8000 });
  await el.click();
};

const clickDrawerItem = async (label) => {
  const el = page.locator('.drawer .nav-item').filter({ hasText: label }).first();
  await el.waitFor({ state: 'visible', timeout: 8000 });
  await el.click();
};

const clickText = async (text) => {
  const el = page.getByText(text, { exact: true }).first();
  await el.waitFor({ state: 'visible', timeout: 8000 });
  await el.click();
};

try {
  trace('goto');
  // ?debug=1 exposes window.shosoDebug so the font rows can be seeded below.
  await page.goto(`${BASE}/?debug=1`, { waitUntil: 'networkidle' });
  trace('loaded');
  // demo books are seeded automatically in browser mode
  await page.waitForSelector('.book-row', { timeout: 45000 });
  trace('rows ready');

  await step('drawer', async () => {
    await clickTitle('תפריט');
    await page.waitForSelector('.drawer', { timeout: 6000 });
    await shot('02-drawer');
  });

  await step('books list', async () => {
    await clickDrawerItem('ספרים ומסמכים');
    await page.waitForSelector('.vgrid', { timeout: 6000 });
    // use the real row actions so the gold "active" chips are genuine state
    await page.locator('.book-row').nth(1).locator('.row-actions .icon-btn').nth(0).click();
    await page.locator('.book-row').nth(2).locator('.row-actions .icon-btn').nth(1).click();
    await page.locator('.book-row').nth(3).locator('.row-actions .icon-btn').nth(2).click();
    await page.waitForTimeout(400);
    await shot('03-books-list');
  });

  await step('books tiles', async () => {
    // ReadEra's four library views are all reachable from the overflow menu
    await clickTitle('עוד');
    await page.locator('.topbar-menu-pop button').filter({ hasText: 'תמונות ממוזערות' }).click();
    await page.waitForSelector('.vgrid.thumbs .book-tile', { timeout: 6000 });
    await shot('04-books-thumbs');

    await clickTitle('עוד');
    await page.locator('.topbar-menu-pop button').filter({ hasText: 'תצוגה תמציתית' }).click();
    await page.waitForSelector('.brief-row', { timeout: 6000 });
    await shot('04b-books-brief');

    await clickTitle('עוד');
    await page.locator('.topbar-menu-pop button').filter({ hasText: 'כריכות' }).click();
    await page.waitForSelector('.vgrid.tiles .book-tile', { timeout: 6000 });
    await shot('04c-books-grid');

    await clickTitle('עוד');
    await page.locator('.topbar-menu-pop button').filter({ hasText: 'תצוגה מלאה' }).click();
    await page.waitForSelector('.book-row', { timeout: 6000 });
  });

  await step('reader', async () => {
    // the EPUB demo book is the long one: a tap opens ReadEra's description
    // screen, and only the explicit read button opens the book
    await ensureNoSelection();
    await page.locator('.book-row h3').filter({ hasText: 'הספר הישן' }).first().click();
    await page.waitForSelector('.book-detail', { timeout: 10000 });
    await page.waitForSelector('.bd-read', { timeout: 6000 });
    await page.locator('.bd-read').click();
    await page.waitForSelector('.book-scroll', { timeout: 45000 });
    await page.mouse.move(700, 450);
    await page.waitForTimeout(700);
    // real reading progress so "Reading Now" is meaningful later
    await page.mouse.wheel(0, 620);
    await page.waitForTimeout(1400);
    await page.mouse.move(700, 450);
    await shot('05-reader-night');
  });

  await step('links in a book', async () => {
    // A book is HTML and may hold links. Clicking one used to navigate the whole
    // window away from the app (a blank screen with no way back) – this clicks a
    // real link inside the running reader and proves the app stays where it is.
    const before = page.url();
    await page.evaluate(() => {
      const content = document.querySelector('.book-scroll .book-page');
      if (!content) throw new Error('no book page to add a link to');
      const link = document.createElement('a');
      link.id = 'ci-link-probe';
      link.href = 'https://example.com/shoso-link-probe';
      link.textContent = 'קישור בדיקה';
      link.style.cssText = 'position:absolute;top:400px;left:60px;z-index:50;color:#ff0;font-size:20px';
      content.appendChild(link);
    });
    await page.locator('#ci-link-probe').click();
    await page.waitForTimeout(900);
    const after = page.url();
    const stillReading = await page.locator('.book-scroll').count();
    trace(`links: url ${before === after ? 'unchanged' : 'CHANGED to ' + after} · reader on screen ${stillReading}`);
    if (before !== after) throw new Error('a link inside the book navigated the app away');
    if (!stillReading) throw new Error('the reader disappeared after clicking a link');
    await page.evaluate(() => document.getElementById('ci-link-probe')?.remove());
  });

  await step('reader settings', async () => {
    await showUi();
    await clickTitle('הגדרות קריאה (A)');
    await page.waitForSelector('.reader-settings', { timeout: 6000 });
    await shot('06-reader-settings');
    // the sheet scrolls – the niqqud / automatic-reading rows are below
    await page.locator('.reader-settings').evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await shot('06b-reader-settings-bottom');
    await page.locator('.reader-settings').evaluate((el) => { el.scrollTop = 0; });
  });

  await step('sepia mode', async () => {
    await page
      .locator('.rs-block', { hasText: 'מצב צבע' })
      .locator('select')
      .selectOption('sepia', { timeout: 6000 });
    await page.waitForTimeout(600);
    await shot('07-reader-sepia');
  });

  await step('toc', async () => {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
    await showUi();
    await clickTitle('תוכן עניינים (T)');
    await page.waitForSelector('.toc-list', { timeout: 6000 });
    await shot('08-reader-toc');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
  });

  await step('fullscreen', async () => {
    // Fullscreen removes the window chrome, so the capture has to prove the app
    // itself offers a way out – and that Escape is honoured.
    await showUi();
    await clickTitle('עוד');
    await page.waitForSelector('.row-menu', { timeout: 6000 });
    await shot('21-reader-menu');
    await page.locator('.row-menu button').filter({ hasText: 'מסך מלא' }).first().click();
    await page.waitForFunction(() => Boolean(document.fullscreenElement), null, { timeout: 6000 })
      .catch(() => {});
    const active = await page.evaluate(() => Boolean(document.fullscreenElement));
    trace(`fullscreen active: ${active}`);
    if (!active) return;
    await showUi();
    await page.waitForSelector('.fullscreen-exit', { timeout: 6000 });
    await shot('22-fullscreen-exit');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.fullscreenElement, null, { timeout: 6000 });
    const stillReading = await page.evaluate(() => Boolean(document.querySelector('.book-scroll')));
    trace(`escape left fullscreen, book still open: ${stillReading}`);
    await shot('23-after-fullscreen');
  });

  await step('book typography', async () => {
    // The demo EPUB carries its own stylesheet: a big word inside a sentence,
    // a small one next to it, and a chapter number of its own.
    await page.waitForSelector('.book-chapter .chapter-num', { timeout: 8000 });
    await page.evaluate(() => {
      const el = document.querySelector('.book-scroll');
      if (el) el.scrollTop = 0;
    });
    await showUi();
    await shot('24-book-typography');
    const sizes = await page.evaluate(() => {
      const big = document.querySelector('.book-chapter span.big');
      const small = document.querySelector('.book-chapter span.small');
      const num = document.querySelector('.book-chapter .chapter-num');
      const px = (el) => (el ? Math.round(parseFloat(getComputedStyle(el).fontSize)) : 0);
      return { big: px(big), small: px(small), num: px(num) };
    });
    trace(`book typography: big ${sizes.big}px, small ${sizes.small}px, chapter number ${sizes.num}px`);
  });

  await step('page turning', async () => {
    await showUi();
    await clickTitle('הגדרות קריאה (A)');
    await page.waitForSelector('.reader-settings', { timeout: 6000 });
    await page.locator('.reader-settings select').first().selectOption('paginated');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.book-pages-flow', { timeout: 6000 });
    await page.waitForTimeout(600);
    await showUi();
    await shot('25-reader-pages');
    const before = await page.locator('.page-label').first().textContent();
    await page.keyboard.press('ArrowLeft');
    await page.waitForTimeout(700);
    await showUi();
    await shot('26-reader-pages-next');
    const after = await page.locator('.page-label').first().textContent();
    trace(`page turn: "${before}" -> "${after}"`);
    if (before === after) throw new Error('the page did not turn');
    // back to vertical reading for the rest of the run
    await showUi();
    await clickTitle('הגדרות קריאה (A)');
    await page.waitForSelector('.reader-settings', { timeout: 6000 });
    await page.locator('.reader-settings select').first().selectOption('scroll');
    await page.keyboard.press('Escape');
  });

  await step('arrow keys', async () => {
    // The reader must move with the arrows: pages in "אופקי", screens in "אנכי",
    // and Home/End to the ends of the book – in the direction the book reads.
    const top = () => page.evaluate(() => Math.round(document.querySelector('.book-scroll')?.scrollTop || 0));
    await page.evaluate(() => {
      const el = document.querySelector('.book-scroll');
      if (el) el.scrollTop = 0;
    });
    await page.waitForTimeout(250);
    const start = await top();
    await page.keyboard.press('ArrowLeft'); // Hebrew book: left is forward
    await page.waitForTimeout(700);
    const pageTop = await top();
    await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(400);
    const line = await top();
    await page.keyboard.press('End');
    await page.waitForTimeout(900);
    const end = await top();
    await page.keyboard.press('Home');
    await page.waitForTimeout(900);
    const home = await top();
    await shot('36-arrows');
    trace(`arrows: scrollTop ${start} → ← ${pageTop} → ↓ ${line} → End ${end} → Home ${home}`);
    if (!(pageTop > start)) throw new Error('the forward arrow did not move the text');
    if (!(line > pageTop)) throw new Error('ArrowDown did not move the text');
    if (!(end > line)) throw new Error('End did not jump to the end of the book');
    if (!(home < end)) throw new Error('Home did not jump back');

    // Clicking the progress bar must not take the arrows away from the reader.
    const bar = page.locator('.seek').last();
    const box = await bar.boundingBox();
    await page.mouse.click(box.x + box.width * 0.4, box.y + box.height / 2);
    await page.waitForTimeout(300);
    const focused = await page.evaluate(() => document.activeElement?.className || '');
    const before = (await page.locator('.reader-progress .page-label').last().textContent()) || '';
    await page.keyboard.press('ArrowLeft');
    await page.waitForTimeout(700);
    const after = (await page.locator('.reader-progress .page-label').last().textContent()) || '';
    trace(`arrows after clicking the bar: focus "${focused}", percent "${before}" -> "${after}"`);
    if (focused.includes('seek')) throw new Error('the progress bar swallowed the keyboard focus');
    if (before === after) throw new Error('the arrow did nothing after clicking the bar');
  });

  await step('reader fonts', async () => {
    // A machine with no font folder has no rows to show, so seed two: one that
    // covers Hebrew + niqqud, and a Latin-only face (the niqqud problem in the
    // flesh). The 06 shot stays as the empty state.
    await page.evaluate(() => {
      window.shosoDebug?.setState({
        customFonts: [
          { file: 'FrankRuhlLibre-Regular.ttf', label: 'Frank Ruhl Libre', path: '/fonts/FrankRuhlLibre-Regular.ttf', coverage: { ok: true, latin: true, hebrew: true, niqqud: true } },
          { file: 'Merriweather-Regular.ttf', label: 'Merriweather', path: '/fonts/Merriweather-Regular.ttf', coverage: { ok: true, latin: true, hebrew: false, niqqud: false } },
        ],
      });
    });
    await showUi();
    await clickTitle('הגדרות קריאה (A)');
    await page.waitForSelector('.rs-font-row', { timeout: 6000 });
    await page.locator('.rs-block', { hasText: 'גופן' }).first().scrollIntoViewIfNeeded();
    await shot('27-reader-fonts');
    const rows = await page.locator('.rs-font-row').count();
    const deletes = await page.locator('.rs-font-del').count();
    trace(`reader fonts: ${rows} rows, ${deletes} delete buttons, labels: ${await page.locator('.rs-font-name').allTextContents()}`);
    if (rows !== 2 || deletes !== 2) throw new Error('the font rows or their delete buttons are missing');
  });

  await step('niqqud warning', async () => {
    // Choosing the Latin-only face has to say why the page still looks the same.
    await page.locator('.rs-block', { hasText: 'גופן' }).first().locator('select').selectOption('user:Merriweather-Regular.ttf');
    await page.waitForSelector('.rs-warn', { timeout: 6000 });
    await shot('28-reader-font-warning');
    trace(`font warning: ${(await page.locator('.rs-warn').first().textContent()).replace(/\s+/g, ' ').slice(0, 70)}`);
    await page.locator('.rs-block', { hasText: 'גופן' }).first().locator('select').selectOption('book');
    await page.evaluate(() => window.shosoDebug?.setState({ customFonts: [] }));
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
  });

  await step('draggable progress', async () => {
    await showUi();
    const bar = page.locator('.seek').last();
    await bar.waitFor({ timeout: 6000 });
    const box = await bar.boundingBox();
    const ticks = await page.locator('.seek-tick').count();
    await shot('29-reader-seek');
    const before = (await page.locator('.reader-progress .page-label').last().textContent()) || '';
    const pageBefore = (await page.locator('.page-label').first().textContent()) || '';
    // Press in the middle of the bar, then drag to the far left – in a
    // right-to-left reader that is the end of the book.
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(150);
    await shot('30-reader-seek-drag');
    await page.mouse.move(box.x + box.width * 0.02, box.y + box.height / 2, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(600);
    const after = (await page.locator('.reader-progress .page-label').last().textContent()) || '';
    const pageAfter = (await page.locator('.page-label').first().textContent()) || '';
    const scrolled = await page.evaluate(() => Math.round(document.querySelector('.book-scroll')?.scrollTop || 0));
    trace(`seek: ${ticks} chapter ticks, percent "${before}" -> "${after}", page "${pageBefore}" -> "${pageAfter}", scrollTop ${scrolled}px`);
    const bubble = await page.locator('.seek-bubble').count();
    trace(`seek bubble during drag: ${bubble > 0 ? 'shown' : 'no'}`);
    if (ticks < 2) throw new Error(`the bar has no chapter ticks (${ticks})`);
    if (before === after || scrolled <= 0) throw new Error('dragging the progress bar did not move the book');
  });

  await step('bundled fonts really change the page', async () => {
    // The complaint was that choosing another font changed nothing. Prove it
    // with the real page: the computed family, the loaded face, and a measured
    // width for the same Hebrew sentence in both faces.
    const openSettings = async () => {
      await showUi();
      await clickTitle('הגדרות קריאה (A)');
      await page.waitForSelector('.reader-settings', { timeout: 6000 });
    };
    const pick = async (id) => {
      await page.locator('.rs-block', { hasText: 'גופן' }).first().locator('select').selectOption(id);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(600);
    };
    const sample = () => page.evaluate(async () => {
      await document.fonts.ready;
      const ctx = document.createElement('canvas').getContext('2d');
      const width = (family) => {
        ctx.font = `32px ${family}, serif`;
        return Math.round(ctx.measureText('שלום עולם, ניקוד: בְּרֵאשִׁית').width);
      };
      const chapter = document.querySelector('.book-chapter p') || document.querySelector('.book-chapter');
      return {
        computed: getComputedStyle(chapter).fontFamily,
        frankLoaded: document.fonts.check('16px "Frank Ruhl Libre"'),
        rubikLoaded: document.fonts.check('16px "Rubik"'),
        frankWidth: width('"Frank Ruhl Libre"'),
        rubikWidth: width('"Rubik"'),
      };
    });

    // the previous step dragged the bar to the end of the book – start at the top
    await page.evaluate(() => {
      const el = document.querySelector('.book-scroll');
      if (el) el.scrollTop = 0;
    });
    await page.waitForTimeout(300);

    await openSettings();
    await pick('frank');
    await shot('34-font-frank');
    const a = await sample();

    await openSettings();
    await pick('rubik');
    await shot('35-font-rubik');
    const b = await sample();

    trace(`fonts: frank "${a.computed.slice(0, 40)}" loaded=${a.frankLoaded} width=${a.frankWidth} · rubik "${b.computed.slice(0, 40)}" loaded=${b.rubikLoaded} width=${b.rubikWidth}`);
    if (!a.computed.includes('Frank Ruhl Libre')) throw new Error('the chosen font never reached the page');
    if (!b.computed.includes('Rubik')) throw new Error('the second font never reached the page');
    if (!a.frankLoaded || !b.rubikLoaded) throw new Error('the bundled faces are not loaded');
    if (a.frankWidth === b.rubikWidth) throw new Error('both faces render at the same width');

    await openSettings();
    await pick('book');
  });

  await step('random card', async () => {
    // The dice sheet: one book, its cover, its own blurb, and a real drag.
    await clickTitle('חזרה (Esc)');
    await page.waitForSelector('.vgrid', { timeout: 10000 });
    await clickTitle('תפריט');
    await clickDrawerItem('ספר אקראי');
    await page.waitForSelector('.random-card.front', { timeout: 8000 });
    await page.waitForTimeout(800); // the annotation is read out of the file
    await shot('31-random-card');
    const card = page.locator('.random-card.front');
    const title = ((await card.locator('.random-title').textContent()) || '').trim();
    const desc = ((await card.locator('.random-desc').textContent()) || '').trim();
    const foot = ((await page.locator('.random-foot').textContent()) || '').replace(/\s+/g, ' ').trim();
    trace(`random card: "${title}", description ${desc.length} chars, ${foot}`);
    if (desc.length < 40) throw new Error('the card has no description');

    const box = await card.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.5);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 150, box.y + box.height * 0.5, { steps: 10 });
    await shot('32-random-card-drag');
    await page.mouse.up();
    await page.waitForTimeout(800);
    const nextTitle = ((await page.locator('.random-card.front .random-title').textContent()) || '').trim();
    await shot('33-random-card-next');
    const saved = await page.evaluate(() => ((window.shosoDebug?.getState().toRead) || []).length);
    trace(`random swipe right: "${title}" -> "${nextTitle}", saved to לקריאה: ${saved}`);
    if (nextTitle === title) throw new Error('the deck did not deal the next book');
    if (saved < 1) throw new Error('the swiped book was not saved to לקריאה');

    // back to the library so the next steps start from the same place as before
    await clickTitle('תפריט');
    await clickDrawerItem('ספרים ומסמכים');
    await page.waitForSelector('.vgrid', { timeout: 10000 });
  });

  await step('authors', async () => {
    await showUi();
    await page.waitForSelector('.vgrid', { timeout: 10000 });
    await clickTitle('תפריט');
    await clickDrawerItem('מחברים');
    await page.waitForSelector('.author-card', { timeout: 10000 });
    await shot('09-authors');
  });

  await step('genres', async () => {
    await clickTitle('תפריט');
    await clickDrawerItem('ז׳אנרים וסגנונות');
    await page.waitForSelector('.authors-grid .author-card', { timeout: 10000 });
    await shot('17-genres');
    await page.locator('.authors-grid .author-card').first().click();
    await page.waitForSelector('.detail-head', { timeout: 8000 });
    await shot('18-genre-books');
    await clickTitle('חזרה');
    await page.waitForSelector('.authors-grid', { timeout: 8000 });
  });

  await step('settings', async () => {
    await clickTitle('תפריט');
    await clickDrawerItem('הגדרות');
    await page.waitForSelector('.settings-view', { timeout: 10000 });
    await shot('10-settings');
    // the fonts section: what the app ships, the book's own font, adding one
    await page.evaluate(() => {
      const section = [...document.querySelectorAll('.settings-section')]
        .find((el) => el.textContent.startsWith('גופנים'));
      if (section) section.scrollIntoView({ block: 'center' });
    });
    await page.waitForTimeout(400);
    await shot('27-settings-fonts');
  });

  await step('trash', async () => {
    await clickTitle('תפריט');
    await clickDrawerItem('אשפה');
    await page.waitForTimeout(800);
    await shot('11-trash');
  });

  await step('reading now', async () => {
    await clickTitle('תפריט');
    await clickDrawerItem('קורא עכשיו');
    await page.waitForSelector('.book-row', { timeout: 10000 });
    await shot('01-reading-now');
  });

  await step('selection', async () => {
    await ensureNoSelection();
    await clickTitle('תפריט');
    await clickDrawerItem('ספרים ומסמכים');
    await page.waitForSelector('.book-row', { timeout: 10000 });
    // selection starts from the tick on the cover – a row tap opens the book
    await page.locator('.book-row').nth(0).hover();
    await page.locator('.book-row').nth(0).locator('.select-tick').click();
    await page.locator('.book-row').nth(1).locator('.select-tick').click();
    await page.waitForSelector('.selection-bar', { timeout: 6000 });
    await shot('13-selection');
    await clickTitle('בטל בחירה (Esc)');
    await page.waitForTimeout(300);
  });

  /** A real mouse drag over a paragraph – exactly how a reader selects text. */
  const dragSelect = async (index = 0) => {
    const p = page.locator('.book-chapter p').nth(index);
    await p.scrollIntoViewIfNeeded();
    const box = await p.boundingBox();
    if (!box) throw new Error('paragraph has no box');
    const y = box.y + Math.min(18, box.height / 2);
    // Hebrew runs right-to-left: start on the right edge and pull left
    await page.mouse.move(box.x + box.width - 6, y);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.32, y, { steps: 14 });
    await page.mouse.up();
    const text = await page.evaluate(() => window.getSelection().toString().trim());
    trace(`selected ${text.length} chars`);
    return text;
  };

  await step('highlights', async () => {
    await ensureNoSelection();
    await clickTitle('תפריט');
    await clickDrawerItem('ספרים ומסמכים');
    await page.waitForSelector('.book-row', { timeout: 10000 });
    await page.locator('.book-row h3').filter({ hasText: 'הספר הישן' }).first().click();
    await page.waitForSelector('.book-detail', { timeout: 10000 });
    await page.locator('.bd-read').click();
    await page.waitForSelector('.book-scroll', { timeout: 45000 });
    await page.waitForTimeout(800);

    await dragSelect(0);
    await page.waitForSelector('.sel-bar', { timeout: 6000 });
    await shot('14-selection-bar');

    await page.locator('.sel-dot.dot-yellow').click();
    await page.waitForSelector('mark.shoso-hl', { timeout: 6000 });
    await page.waitForTimeout(300);

    await dragSelect(5);
    await page.waitForSelector('.sel-bar', { timeout: 6000 });
    await page.locator('.sel-dot.dot-blue').click();
    await page.waitForTimeout(400);

    await showUi();
    await clickTitle('הדגשות');
    await page.waitForSelector('.highlights-list', { timeout: 6000 });
    await shot('15-highlights');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
  });

  await step('automatic reading', async () => {
    await showUi();
    await clickTitle('קריאה אוטומטית (P)');
    await page.waitForTimeout(1600);
    await showUi();
    await shot('16-auto-reading');
    await clickTitle('קריאה אוטומטית (P)');
    await page.waitForTimeout(300);
    await showUi();
    await clickTitle('חזרה (Esc)');
    await page.waitForSelector('.vgrid', { timeout: 10000 });
  });

  await step('book detail', async () => {
    await ensureNoSelection();
    await clickTitle('תפריט');
    await clickDrawerItem('ספרים ומסמכים');
    await page.waitForSelector('.book-row', { timeout: 10000 });
    await page.locator('.book-row h3').filter({ hasText: 'הספר הישן' }).first().click();
    await page.waitForSelector('.book-detail', { timeout: 10000 });
    // the annotation is read from the file itself – wait for it, not for a timer
    await page.waitForSelector('.bd-desc:not(.loading)', { timeout: 15000 });
    await shot('12-book-detail');
  });

  await step('factory reset', async () => {
    // the last step on purpose – it wipes the demo library the others need
    await ensureNoSelection();
    // the book-detail screen swaps the menu button for "חזרה" – go back first
    if (await page.locator('[title="חזרה"]').count()) {
      await clickTitle('חזרה');
      await page.waitForSelector('.vgrid, .book-row, .book-tile', { timeout: 8000 });
    }
    await clickTitle('תפריט');
    await clickDrawerItem('הגדרות');
    await page.waitForSelector('.settings-view', { timeout: 10000 });

    const rowButtons = page.locator('.settings-row-btn');
    await rowButtons.nth(1).scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    await shot('37-reset-section');

    await rowButtons.nth(1).click();
    await page.waitForSelector('.reset-modal', { timeout: 6000 });
    const confirm = page.locator('.reset-actions .btn.danger');
    if (await confirm.isEnabled()) throw new Error('the full reset was unlockable without typing');
    await shot('37-reset-dialog');

    await page.locator('.reset-confirm-input').fill('איפוס');
    if (!(await confirm.isEnabled())) throw new Error('typing איפוס did not unlock the reset button');
    await confirm.click();
    await page.waitForSelector('.reset-modal', { state: 'detached', timeout: 10000 });
    await page.waitForTimeout(600);

    // the store, as the browser keeps it: empty library, default look
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('shoso.books.state.v1') || '{}'));
    const booksLeft = await page.locator('.book-row, .book-tile').count();
    trace(`reset: view ${saved.view} · theme ${saved.theme} · progress ${Object.keys(saved.progress || {}).length} · favourites ${(saved.favorites || []).length} · rows on screen ${booksLeft}`);
    if (saved.theme !== 'dark') throw new Error(`theme after reset is ${saved.theme}`);
    if (Object.keys(saved.progress || {}).length) throw new Error('progress survived the reset');
    if ((saved.favorites || []).length) throw new Error('favourites survived the reset');
    if (booksLeft) throw new Error(`${booksLeft} book rows survived the reset`);

    // and the library view really shows itself as empty
    await clickTitle('תפריט');
    await clickDrawerItem('ספרים ומסמכים');
    await page.waitForTimeout(600);
    if (await page.locator('.book-row').count()) throw new Error('the library view still lists books');
    await shot('37-reset');
  });
} catch (err) {
  console.error('screenshot run failed:', err.message);
  writeFileSync(`${OUT}/99-error.txt`, `fatal: ${err.message}\n`, 'utf8');
  await page.screenshot({ path: `${OUT}/99-failure.png` }).catch(() => {});
} finally {
  await browser.close();
}

trace('done');
if (failures.length) {
  trace(`FAILED steps (${failures.length}): ${failures.join(', ')}`);
  process.exitCode = 1;
}
