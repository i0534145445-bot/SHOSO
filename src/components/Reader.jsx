import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  useStore, getState, bookById, closeBook, saveProgress, markFinished,
  addBookmark, removeBookmark, updateReader, addReadingTime, toast, setState,
  addHighlight, removeHighlight, fontOptions, addAppFonts, removeAppFont,
} from '../lib/store.js';
import { readBookBuffer, isDesktop } from '../lib/platform.js';
import { handleContentLink } from '../lib/links.js';
import { coverageLabel } from '../lib/fontcoverage.js';
import SeekBar from './SeekBar.jsx';
import { parseBookBuffer, searchChapters, renderPdfPage, loadPdf, DETECTED_ONLY_EXT, extOf } from '../lib/parsers.js';
import { COLOR_MODES } from '../lib/store.js';
import { useFullscreen, toggleFullscreen, exitFullscreen, isFullscreen } from '../lib/fullscreen.js';
import {
  paintHighlights, stripNiqqudHtml, normalizeSpace, stripNiqqud, shortQuote, HIGHLIGHT_COLORS,
} from '../lib/annotate.js';
import {
  IconBack, IconToc, IconSearch, IconBookmark, IconTts, IconFullscreen, IconFullscreenExit,
  IconClose, IconZoomIn, IconZoomOut, IconStop,
  IconMore, IconSettings, IconBookmarkSolid, IconPause, IconPlay, IconColorLens,
  IconArrowDropDown, IconAddCircleOutline, IconRemoveCircleOutline,
  IconChevron, IconChevronLeft, IconTrash, IconPlus,
} from '../lib/icons.jsx';

/** Readera's colour-mode swatches. */
const MODE_SWATCH = {
  light: { bg: '#fbf7ef', fg: '#3b3833' },
  sepia: { bg: '#f7e0c7', fg: '#5b4632' },
  dark: { bg: '#101a1e', fg: '#a9b6ba' },
  night: { bg: '#000000', fg: '#8d8981' },
  console: { bg: '#050809', fg: '#3fd15c' },
};

const TTS_RATES = [0.75, 1, 1.25, 1.5, 2];

export default function Reader() {
  const currentBookId = useStore((s) => s.currentBookId);
  const readerSettings = useStore((s) => s.reader);
  const bookmarks = useStore((s) => s.bookmarks[currentBookId] || []);
  const highlights = useStore((s) => (currentBookId ? s.highlights[currentBookId] : null) || []);
  const book = bookById(currentBookId);

  const [parsed, setParsed] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [panel, setPanel] = useState(null); // 'toc' | 'search' | 'bookmarks' | 'settings' | null
  const [uiVisible, setUiVisible] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [currentChapter, setCurrentChapter] = useState(0);
  const [percent, setPercent] = useState(0);
  const [pageInfo, setPageInfo] = useState({ page: 1, pages: 1 });
  const [pdfPage, setPdfPage] = useState(1);
  const [pdfZoom, setPdfZoom] = useState(1.5);
  const [tts, setTts] = useState({ playing: false, rate: 1 });
  const [moreOpen, setMoreOpen] = useState(false);
  const fullscreen = useFullscreen();
  // Fonts the reader added to the app live in the settings screen, so the
  // picker has to follow them.
  const customFonts = useStore((s) => s.customFonts) || [];
  const [ttsText, setTtsText] = useState('');
  const [selection, setSelection] = useState(null); // { quote, chapter, top, left }

  const scrollRef = useRef(null);
  const clipRef = useRef(null);
  const flowRef = useRef(null);
  const pageStep = useRef(0);
  const restoredPage = useRef('');
  const [pageIdx, setPageIdx] = useState(0);
  const [pageTotal, setPageTotal] = useState(1);
  const [pageWidth, setPageWidth] = useState(0);
  // The text stays invisible until the saved position has been applied: the
  // first paint must not show page 1 (often the cover picture, huge) and then
  // jump to where the reader actually was.
  const [positioned, setPositioned] = useState(false);
  const chapterRefs = useRef([]);
  const pdfCanvasRef = useRef(null);
  const pdfDocRef = useRef(null);
  const saveTimer = useRef(null);
  const readingStart = useRef(Date.now());
  const uiTimer = useRef(null);

  /* ---------- scrolling that also works without Element.scrollBy ---------- */
  const scrollByTop = (el, delta, smooth = false) => {
    if (!el) return;
    if (typeof el.scrollBy === 'function') {
      el.scrollBy({ top: delta, behavior: smooth ? 'smooth' : 'auto' });
      return;
    }
    el.scrollTop = Math.max(0, (el.scrollTop || 0) + delta);
  };
  const scrollToTop = (el, top, smooth = true) => {
    if (!el) return;
    if (typeof el.scrollTo === 'function') {
      el.scrollTo({ top, behavior: smooth ? 'smooth' : 'auto' });
      return;
    }
    el.scrollTop = Math.max(0, top);
  };

  /* ---------- load book ---------- */
  useEffect(() => {
    if (!book) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setParsed(null);
    setPositioned(false);
    readingStart.current = Date.now();
    (async () => {
      try {
        const ext = book.ext || extOf(book.fileName);
        if (DETECTED_ONLY_EXT.has(ext)) {
          throw new Error(`הפורמט ${book.format} נתמך בזיהוי בלבד בגרסה זו. נסה להמיר את הספר ל-EPUB או PDF.`);
        }
        const buffer = await readBookBuffer(book);
        if (cancelled) return;
        if (ext === '.pdf') {
          const loaded = await loadPdf(buffer);
          if (cancelled) return;
          pdfDocRef.current = loaded.pdf;
          const saved = getState().progress[book.id];
          setPdfPage(saved?.page || 1);
          setParsed({
            format: 'PDF',
            title: loaded.title || book.title,
            author: loaded.author || book.author,
            pageCount: loaded.pageCount,
            outline: loaded.outline,
            direction: 'ltr',
          });
        } else {
          const result = await parseBookBuffer(buffer, ext);
          if (cancelled) return;
          pdfDocRef.current = null;
          const saved = getState().progress[book.id];
          setCurrentChapter(saved?.chapter || 0);
          setPercent(saved?.percent || 0);
          setParsed(result);
        }
      } catch (err) {
        if (!cancelled) setError(err.message || 'שגיאה בפתיחת הספר');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [book?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------- restore scroll position ---------- */
  useEffect(() => {
    if (!parsed) return;
    if (parsed.format === 'PDF') { setPositioned(true); return; }
    if (readerSettings.mode === 'paginated') return; // pages are restored by page number
    const saved = getState().progress[book.id];
    requestAnimationFrame(() => {
      if (scrollRef.current && saved?.scroll) scrollRef.current.scrollTop = saved.scroll;
      setPositioned(true);
    });
  }, [parsed?.format, readerSettings.mode]); // eslint-disable-line react-hooks/exhaustive-deps

  // Never keep the text hidden because a restore did not happen (empty book,
  // a format without a saved position…): show it shortly after all.
  useEffect(() => {
    if (!parsed || positioned) return undefined;
    const id = setTimeout(() => setPositioned(true), 320);
    return () => clearTimeout(id);
  }, [parsed, positioned]);

  /* ---------- PDF rendering ---------- */
  useEffect(() => {
    if (!parsed || parsed.format !== 'PDF' || !pdfDocRef.current || !pdfCanvasRef.current) return;
    let cancelled = false;
    renderPdfPage(pdfDocRef.current, pdfPage, pdfCanvasRef.current, pdfZoom).catch(() => {});
    const pct = Math.round((pdfPage / parsed.pageCount) * 100);
    setPercent(pct);
    saveTimer.current = setTimeout(() => {
      saveProgress(book.id, { page: pdfPage, percent: pct, finished: pct >= 100 });
    }, 500);
    return () => { cancelled = true; clearTimeout(saveTimer.current); };
  }, [parsed?.format, pdfPage, pdfZoom]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------- page count (Readera's "3 מתוך 12") ---------- */
  const measurePages = useCallback(() => {
    const el = scrollRef.current;
    if (!el || !parsed || parsed.format === 'PDF') return;
    const pages = Math.max(1, Math.ceil(el.scrollHeight / Math.max(1, el.clientHeight)));
    const page = Math.min(pages, Math.floor(el.scrollTop / Math.max(1, el.clientHeight)) + 1);
    setPageInfo({ page, pages });
  }, [parsed]);

  useEffect(() => {
    measurePages();
    const onResize = () => measurePages();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [measurePages, parsed?.format, parsed?.chapters?.length, readerSettings.fontSize, readerSettings.lineHeight, readerSettings.maxWidth, readerSettings.margins]);

  /* ---------- real page turning (דפדוף) ----------
   In "אופקי" the book flows into CSS columns exactly one screen wide, so a
   turn is one column – the text never moves under the reader's eyes the way a
   scroll does, and the book's own chapter breaks start a new page. */
  const isPdf = parsed?.format === 'PDF';
  const paged = !isPdf && readerSettings.mode === 'paginated';
  const pageShift = parsed?.direction === 'rtl' ? 1 : -1;
  // Which arrow key is "next" depends on the book, not on the app's language.
  const rtlBook = parsed?.direction === 'rtl';
  const nextArrow = rtlBook ? '←' : '→';
  const prevArrow = rtlBook ? '→' : '←';

  const measurePaged = useCallback(() => {
    const clip = clipRef.current;
    const flow = flowRef.current;
    if (!clip || !flow) return;
    const width = clip.clientWidth;
    if (!width) return;
    setPageWidth((prev) => (prev === width ? prev : width));
    pageStep.current = width;
    const flowRect = flow.getBoundingClientRect();
    let extent = width;
    for (const child of flow.children) {
      const rect = child.getBoundingClientRect();
      extent = Math.max(extent, Math.abs(rect.left - flowRect.left) + rect.width, Math.abs(rect.right - flowRect.left));
    }
    const total = Math.max(1, Math.round(extent / width));
    setPageTotal(total);
    setPageIdx((prev) => Math.min(prev, total - 1));
  }, []);

  useEffect(() => {
    if (!paged) return undefined;
    measurePaged();
    const onResize = () => measurePaged();
    window.addEventListener('resize', onResize);
    let observer = null;
    if (typeof ResizeObserver !== 'undefined' && clipRef.current) {
      observer = new ResizeObserver(onResize);
      observer.observe(clipRef.current);
    }
    return () => {
      window.removeEventListener('resize', onResize);
      if (observer) observer.disconnect();
    };
  }, [
    paged, measurePaged, parsed, pageWidth,
    readerSettings.fontSize, readerSettings.lineHeight, readerSettings.fontFamily,
    readerSettings.margins, readerSettings.maxWidth, readerSettings.bookStyles,
    readerSettings.niqqud, readerSettings.justify,
  ]);

  // Move the flow to the current page.
  useEffect(() => {
    const flow = flowRef.current;
    if (!flow || !paged) return;
    const offset = pageShift * pageIdx * (pageStep.current || pageWidth || 0);
    flow.style.transform = `translateX(${offset}px)`;
  }, [paged, pageIdx, pageTotal, pageWidth, pageShift, parsed]);

  // Where does the reader start? The saved percentage of the book.
  useEffect(() => {
    if (!paged || !book?.id) return;
    if (pageTotal <= 1) { setPositioned(true); return; }
    const mark = `${book.id}:${pageTotal}`;
    if (restoredPage.current === mark) return;
    restoredPage.current = mark;
    const saved = Number(getState().progress[book.id]?.percent || 0);
    if (!saved) { setPositioned(true); return; }
    const target = Math.round(((pageTotal - 1) * saved) / 100);
    setPageIdx(Math.max(0, Math.min(pageTotal - 1, target)));
    setPositioned(true);
  }, [paged, book?.id, pageTotal]);

  // Progress and the running chapter follow the page, not a scroll offset.
  useEffect(() => {
    if (!paged) return;
    const flow = flowRef.current;
    if (!flow) return;
    const total = Math.max(1, pageTotal);
    const pct = total > 1 ? Math.round((pageIdx / (total - 1)) * 100) : 0;
    setPercent((prev) => (prev === pct ? prev : pct));
    const flowRect = flow.getBoundingClientRect();
    const width = pageStep.current || pageWidth || 1;
    const mid = pageShift * (pageIdx + 0.5) * width;
    let idx = 0;
    chapterRefs.current.forEach((el, i) => {
      if (!el) return;
      const left = el.getBoundingClientRect().left - flowRect.left;
      if (left <= mid) idx = i;
    });
    setCurrentChapter(idx);
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      saveProgress(book.id, {
        chapter: idx,
        percent: pct,
        page: pageIdx + 1,
        totalPages: total,
        totalChapters: parsed?.chapters?.length || 0,
        finished: pct >= 99,
      });
      if (pct >= 99) markFinished(book.id);
    }, 600);
  }, [paged, pageIdx, pageTotal, pageWidth, book?.id, parsed]);

  /* ---------- chapter ticks for the progress bar ---------- */
  const [ticks, setTicks] = useState([]);

  const measureTicks = useCallback(() => {
    if (isPdf) {
      setTicks((prev) => (prev.length ? [] : prev));
      return;
    }
    const chapters = parsed?.chapters || [];
    if (!chapters.length) {
      setTicks((prev) => (prev.length ? [] : prev));
      return;
    }
    const titleOf = (i) => {
      const title = String(chapters[i]?.title || '').replace(/\s+/g, ' ').trim();
      return title.length > 34 ? `${title.slice(0, 33)}…` : (title || `פרק ${i + 1}`);
    };
    if (paged) {
      const flow = flowRef.current;
      const width = pageStep.current || pageWidth || 0;
      if (!flow || !width) return;
      const flowRect = flow.getBoundingClientRect();
      const total = Math.max(1, pageTotal);
      const list = [];
      chapterRefs.current.forEach((el, i) => {
        if (!el) return;
        const offset = (el.getBoundingClientRect().left - flowRect.left) * pageShift;
        const index = Math.round(offset / width);
        const at = total > 1 ? (index / (total - 1)) * 100 : 0;
        list.push({ at: Math.min(100, Math.max(0, at)), label: titleOf(i) });
      });
      setTicks(list);
      return;
    }
    const el = scrollRef.current;
    if (!el) return;
    const max = Math.max(1, el.scrollHeight);
    const list = [];
    chapterRefs.current.forEach((ref, i) => {
      if (!ref) return;
      list.push({ at: Math.min(100, Math.max(0, (ref.offsetTop / max) * 100)), label: titleOf(i) });
    });
    setTicks(list);
  }, [paged, parsed, pageTotal, pageWidth, pageShift, isPdf]);

  useEffect(() => {
    if (!parsed) return undefined;
    let frame = requestAnimationFrame(measureTicks);
    const onResize = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measureTicks);
    };
    window.addEventListener('resize', onResize);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', onResize);
    };
  }, [
    measureTicks, readerSettings.fontSize, readerSettings.fontFamily,
    readerSettings.lineHeight, readerSettings.margins, readerSettings.maxWidth,
  ]);

  const turnPage = useCallback((dir) => {
    setPageIdx((prev) => {
      const next = Math.max(0, Math.min(Math.max(0, pageTotal - 1), prev + dir));
      return next === prev ? prev : next;
    });
  }, [pageTotal]);

  /* ---------- scroll progress (EPUB/TXT/...) ---------- */
  const scrollFrame = useRef(0);
  const onScroll = useCallback(() => {
    // One measurement per painted frame: reading scrollTop + every chapter's
    // offsetTop on each native scroll event forced a layout per event.
    if (scrollFrame.current) return;
    scrollFrame.current = requestAnimationFrame(() => {
      scrollFrame.current = 0;
      measureScroll();
    });
  }, [parsed, book?.id]);

  const measureScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el || !parsed || parsed.format === 'PDF') return;
    const max = el.scrollHeight - el.clientHeight;
    const pct = max > 0 ? Math.round((el.scrollTop / max) * 100) : 0;
    setPercent((prev) => (prev === pct ? prev : pct));
    // current chapter via refs
    let idx = 0;
    chapterRefs.current.forEach((ref, i) => {
      if (ref && ref.offsetTop <= el.scrollTop + el.clientHeight * 0.3) idx = i;
    });
    setCurrentChapter(idx);
    setPageInfo((prev) => {
      const pages = Math.max(1, Math.ceil(el.scrollHeight / Math.max(1, el.clientHeight)));
      const page = Math.min(pages, Math.floor(el.scrollTop / Math.max(1, el.clientHeight)) + 1);
      return prev.page === page && prev.pages === pages ? prev : { page, pages };
    });
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      saveProgress(book.id, {
        chapter: idx,
        scroll: el.scrollTop,
        percent: pct,
        totalChapters: parsed.chapters?.length || 0,
        finished: pct >= 99,
      });
      if (pct >= 99) markFinished(book.id);
    }, 600);
  }, [parsed, book?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Drag / tap / keyboard on the progress bar. */
  const seekTo = useCallback((fraction) => {
    const f = Math.min(1, Math.max(0, Number(fraction) || 0));
    if (isPdf) {
      const total = Math.max(1, parsed?.pageCount || 1);
      setPdfPage(Math.max(1, Math.min(total, Math.round(1 + f * (total - 1)))));
      return;
    }
    if (paged) {
      const total = Math.max(1, pageTotal);
      setPageIdx(Math.max(0, Math.min(total - 1, Math.round(f * (total - 1)))));
      return;
    }
    const el = scrollRef.current;
    if (!el) return;
    const max = Math.max(0, el.scrollHeight - el.clientHeight);
    el.scrollTop = f * max;
    measureScroll();
  }, [isPdf, paged, parsed, pageTotal, measureScroll]);

  /** What the tooltip above the bar says while dragging. */
  const seekLabel = useCallback((fraction) => {
    const f = Math.min(1, Math.max(0, Number(fraction) || 0));
    const position = f * 100 + 0.01;
    let chapter = '';
    ticks.forEach((tick) => {
      if (tick.at <= position) chapter = tick.label;
    });
    const where = (page, total) => `${chapter ? `${chapter} · ` : ''}עמוד ${page} מתוך ${total}`;
    if (isPdf) {
      const total = Math.max(1, parsed?.pageCount || 1);
      return where(Math.max(1, Math.min(total, Math.round(1 + f * (total - 1)))), total);
    }
    if (paged) {
      const total = Math.max(1, pageTotal);
      return where(Math.round(f * (total - 1)) + 1, total);
    }
    const pages = Math.max(1, pageInfo.pages || 1);
    const page = Math.max(1, Math.min(pages, Math.floor(f * pages) + 1));
    return where(page, pages);
  }, [ticks, isPdf, paged, pageTotal, pageInfo.pages, parsed]);

  /* ---------- paged wheel ---------- */
  const wheelLock = useRef(0);
  const onPagedWheel = useCallback((event) => {
    if (!paged) return;
    event.preventDefault();
    const now = Date.now();
    if (now - wheelLock.current < 280) return;
    const delta = Math.abs(event.deltaY) > Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
    if (Math.abs(delta) < 8) return;
    wheelLock.current = now;
    // wheel down (or swipe left) goes forward, matching the reading direction
    turnPage(delta > 0 ? 1 : -1);
  }, [paged, turnPage]);

  /* ---------- auto-hide UI ---------- */
  const pokeUi = useCallback(() => {
    setUiVisible(true);
    clearTimeout(uiTimer.current);
    // keep the chrome on screen while a panel is open
    if (!panel) uiTimer.current = setTimeout(() => setUiVisible(false), 5000);
  }, [panel]);

  useEffect(() => {
    pokeUi();
    return () => clearTimeout(uiTimer.current);
  }, [pokeUi, panel]);

  useEffect(() => () => cancelAnimationFrame(scrollFrame.current), []);

  /* ---------- reading time ---------- */
  useEffect(() => {
    const iv = setInterval(() => {
      if (book) addReadingTime(book.id, 30);
    }, 30000);
    return () => clearInterval(iv);
  }, [book?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------- TTS ---------- */
  const stopTts = useCallback(() => {
    window.speechSynthesis?.cancel();
    setTts((t) => ({ ...t, playing: false }));
  }, []);

  const speakChapter = useCallback((chapterIndex) => {
    if (!parsed || !window.speechSynthesis) return;
    window.speechSynthesis.cancel();
    const ch = parsed.chapters?.[chapterIndex];
    if (!ch) return;
    const text = ch.html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    if (!text) return;
    const utter = new SpeechSynthesisUtterance(text);
    utter.rate = tts.rate;
    utter.lang = parsed.direction === 'rtl' ? 'he-IL' : 'en-US';
    utter.onend = () => setTts((t) => ({ ...t, playing: false }));
    utter.onerror = () => setTts((t) => ({ ...t, playing: false }));
    setTtsText(text.slice(0, 120));
    setTts((t) => ({ ...t, playing: true }));
    window.speechSynthesis.speak(utter);
  }, [parsed, tts.rate]);

  useEffect(() => () => stopTts(), [stopTts]);

  /* ---------- navigation ---------- */
  const goChapter = useCallback((idx) => {
    if (!parsed?.chapters) return;
    const next = Math.min(parsed.chapters.length - 1, Math.max(0, idx));
    setCurrentChapter(next);
    const flow = flowRef.current;
    if (readerSettings.mode === 'paginated' && flow) {
      // the chapter starts a page – go to the page its column begins on
      const ref = chapterRefs.current[next];
      const step = pageStep.current || 1;
      const flowLeft = flow.getBoundingClientRect().left;
      const offset = ref ? Math.abs((parsed.direction === 'rtl' ? ref.getBoundingClientRect().right - flowLeft : ref.getBoundingClientRect().left - flowLeft)) : 0;
      setPageIdx(Math.max(0, Math.round(offset / step)));
      return;
    }
    const ref = chapterRefs.current[next];
    if (ref && scrollRef.current) {
      scrollToTop(scrollRef.current, ref.offsetTop - 12, true);
    }
  }, [parsed, readerSettings.mode]);

  // One key, two modes: in "אופקי" it turns a page, in "אנכי" it scrolls a screen.
  const pageScroll = useCallback((dir) => {
    if (readerSettings.mode === 'paginated') {
      turnPage(dir);
      return;
    }
    scrollByTop(scrollRef.current, dir * (scrollRef.current?.clientHeight || 0) * 0.9, true);
  }, [readerSettings.mode, turnPage]);

  /** A line or two at a time – the ↑/↓ keys, and it must not feel like a jump. */
  const lineScroll = useCallback((dir) => {
    const step = Math.max(24, Math.round((readerSettings.fontSize || 18) * (readerSettings.lineHeight || 1.7) * 2));
    scrollByTop(scrollRef.current, dir * step, false);
  }, [readerSettings.fontSize, readerSettings.lineHeight]);

  /** First/last chapter, and the page its column starts on. */
  const goEdge = useCallback((where) => {
    if (!parsed?.chapters?.length) return;
    if (isPdf) { setPdfPage(where === 'start' ? 1 : Math.max(1, parsed.pageCount || 1)); return; }
    goChapter(where === 'start' ? 0 : parsed.chapters.length - 1);
  }, [parsed, isPdf, goChapter]);

  /* ---------- highlights ---------- */
  const chapterOf = useCallback((node) => {
    const el = node && (node.nodeType === 1 ? node : node.parentElement);
    const section = el && el.closest ? el.closest('.book-chapter') : null;
    return section ? Number(section.dataset.chapter) || 0 : 0;
  }, []);

  const captureSelection = useCallback(() => {
    const sel = window.getSelection ? window.getSelection() : null;
    const root = scrollRef.current;
    if (!sel || sel.isCollapsed || !sel.rangeCount || !root || !root.contains(sel.anchorNode)) {
      setSelection(null);
      return;
    }
    const quote = normalizeSpace(sel.toString());
    if (quote.length < 2) {
      setSelection(null);
      return;
    }
    const rect = sel.getRangeAt(0).getBoundingClientRect();
    setSelection({
      quote,
      chapter: chapterOf(sel.anchorNode),
      top: Math.max(60, rect.top - 6),
      left: Math.min(window.innerWidth - 90, Math.max(90, rect.left + rect.width / 2)),
    });
  }, [chapterOf]);

  const highlightSelection = useCallback((color) => {
    if (!selection || !book?.id) return;
    addHighlight(book.id, { chapter: selection.chapter, quote: selection.quote, color });
    window.getSelection?.().removeAllRanges();
    setSelection(null);
  }, [selection, book?.id]);

  const copySelection = useCallback(() => {
    if (!selection) return;
    navigator.clipboard?.writeText(selection.quote).then(
      () => toast('הקטע הועתק', 'success'),
      () => toast('לא ניתן להעתיק', 'error'),
    );
    setSelection(null);
  }, [selection]);

  const onContentClick = useCallback((e) => {
    // A link inside the book must never navigate the window away from the app.
    if (handleContentLink(e)) return;
    // A click also ends a text drag; a live selection means the bar should stay.
    const live = window.getSelection ? window.getSelection() : null;
    if (live && !live.isCollapsed) return;
    setSelection(null);
    const mark = e.target.closest ? e.target.closest('mark.shoso-hl') : null;
    if (!mark || !book?.id) return;
    const hit = highlights.find((h) => stripNiqqud(normalizeSpace(h.quote)) === stripNiqqud(normalizeSpace(mark.textContent)));
    if (!hit) return;
    removeHighlight(book.id, hit.id);
    toast('ההדגשה הוסרה', 'info');
  }, [highlights, book?.id]);

  // Repaint after every render of the text: React rewrites the chapters on a
  // font or niqqud change, which throws the old <mark>s away.
  useEffect(() => {
    if (!parsed || parsed.format === 'PDF') return;
    chapterRefs.current.forEach((section, i) => {
      if (!section) return;
      paintHighlights(section, highlights.filter((h) => Number(h.chapter || 0) === i));
    });
  }, [highlights, parsed, readerSettings.niqqud, readerSettings.fontSize, readerSettings.fontFamily]);

  /* ---------- automatic reading ---------- */
  const toggleAutoScroll = useCallback(() => {
    if (readerSettings.autoScroll) {
      updateReader({ autoScroll: false });
      return;
    }
    if (readerSettings.mode !== 'scroll') updateReader({ mode: 'scroll' });
    updateReader({ autoScroll: true });
    toast('קריאה אוטומטית פועלת — גלגלת העכבר עוצרת אותה', 'info');
  }, [readerSettings.autoScroll, readerSettings.mode]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !readerSettings.autoScroll) return undefined;
    let raf = 0;
    const speed = Math.max(0.4, Number(readerSettings.autoScrollSpeed || 20) / 10);
    const step = () => {
      const max = el.scrollHeight - el.clientHeight;
      if (el.scrollTop >= max - 1) {
        updateReader({ autoScroll: false });
        toast('הגעת לסוף הספר', 'success');
        return;
      }
      el.scrollTop += speed;
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    const stop = () => updateReader({ autoScroll: false });
    el.addEventListener('wheel', stop, { passive: true });
    el.addEventListener('touchstart', stop, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      el.removeEventListener('wheel', stop);
      el.removeEventListener('touchstart', stop);
    };
  }, [readerSettings.autoScroll, readerSettings.autoScrollSpeed, parsed]);

  /* ---------- search ---------- */
  const runSearch = useCallback(() => {
    if (!parsed?.chapters) return;
    setSearchResults(searchChapters(parsed.chapters, searchQuery));
  }, [parsed, searchQuery]);

  /* ---------- keyboard ---------- */
  useEffect(() => {
    /**
     * Arrows follow the book, not the screen: in a Hebrew book the next page is
     * to the left, in an English one to the right. And anything with its own
     * arrow behaviour (a text field, the settings dropdowns, a slider) keeps
     * it – stealing those keys broke the select boxes.
     */
    const ownsArrows = (el) => Boolean(el && (
      el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT'
      || el.isContentEditable
    ));
    const nextPage = () => {
      if (isPdf) setPdfPage((p) => Math.min(parsed.pageCount, p + 1));
      else pageScroll(1);
    };
    const prevPage = () => {
      if (isPdf) setPdfPage((p) => Math.max(1, p - 1));
      else pageScroll(-1);
    };
    const onKey = (e) => {
      if (ownsArrows(e.target) || ownsArrows(document.activeElement)) return;
      const rtl = parsed?.direction === 'rtl';
      const forward = rtl ? 'ArrowLeft' : 'ArrowRight';
      const back = rtl ? 'ArrowRight' : 'ArrowLeft';
      if (e.ctrlKey || e.metaKey || e.altKey) {
        // Ctrl + the "next" arrow jumps a whole chapter, the way the shortcuts
        // list always promised.
        if (e.ctrlKey || e.metaKey) {
          if (e.key === forward) { e.preventDefault(); goChapter(currentChapter + 1); }
          else if (e.key === back) { e.preventDefault(); goChapter(currentChapter - 1); }
        }
        return;
      }
      if (e.key === 'Escape') {
        // Fullscreen hides every way out of the window, so Escape must mean
        // "leave fullscreen" before it means anything else.
        if (isFullscreen()) exitFullscreen();
        else if (panel) setPanel(null);
        else closeBook();
      } else if (e.key === forward || e.key === 'PageDown') {
        e.preventDefault();
        nextPage();
      } else if (e.key === back || e.key === 'PageUp') {
        e.preventDefault();
        prevPage();
      } else if (e.key === ' ' && e.shiftKey) {
        e.preventDefault();
        prevPage();
      } else if (e.key === ' ' || e.key === 'Spacebar') {
        e.preventDefault();
        nextPage();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (isPdf || paged) nextPage();
        else lineScroll(1);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (isPdf || paged) prevPage();
        else lineScroll(-1);
      } else if (e.key === 'Home') {
        e.preventDefault();
        goEdge('start');
      } else if (e.key === 'End') {
        e.preventDefault();
        goEdge('end');
      } else if (e.key === 'b' || e.key === 'B') {
        addBookmark(book.id, { chapter: currentChapter, scroll: scrollRef.current?.scrollTop || 0, page: pdfPage });
      } else if (e.key === 't' || e.key === 'T') {
        setPanel((p) => (p === 'toc' ? null : 'toc'));
      } else if (e.key === 's' || e.key === 'S') {
        setPanel((p) => (p === 'search' ? null : 'search'));
      } else if (e.key === 'p' || e.key === 'P') {
        toggleAutoScroll();
      } else if (e.key === 'a' || e.key === 'A') {
        setPanel((p) => (p === 'settings' ? null : 'settings'));
      } else if (e.key === 'f' || e.key === 'F') {
        toggleFullscreen();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    panel, parsed, pageScroll, lineScroll, goEdge, paged, isPdf,
    book?.id, currentChapter, pdfPage, toggleAutoScroll,
  ]);

  // Memoised: the niqqud pass rewrites every chapter's HTML, so it must not run
  // on each scroll tick.
  const renderedChapters = useMemo(() => {
    const list = parsed?.chapters || [];
    if (readerSettings.niqqud !== false) return list;
    return list.map((ch) => ({ ...ch, html: stripNiqqudHtml(ch.html) }));
  }, [parsed, readerSettings.niqqud]);

  if (!book) return null;

  const fontList = fontOptions();
  const font = fontList.find((f) => f.id === readerSettings.fontFamily) || fontList[0];
  const readerStyle = {
    '--reader-font-size': `${readerSettings.fontSize}px`,
    '--reader-line-height': readerSettings.lineHeight,
    '--reader-font-weight': readerSettings.fontWeight || 400,
    '--reader-font': font.value,
    '--reader-margin': `${readerSettings.margins}px`,
    '--reader-max-width': `${readerSettings.maxWidth}px`,
  };

  const tocItems = isPdf
    ? (parsed?.outline || []).map((o, i) => ({ title: o.title || `עמוד ${i + 1}`, page: o.dest ? null : i + 1 }))
    : (parsed?.toc || []);

  return (
    <div className={`reader reader-theme-${readerSettings.theme}${readerSettings.autoScroll ? ' auto-reading' : ''}`} style={readerStyle} onMouseMove={pokeUi}>
      {selection && (
        <div className="sel-bar" style={{ top: selection.top, left: selection.left }} onMouseDown={(e) => e.preventDefault()}>
          {HIGHLIGHT_COLORS.map((c) => (
            <button
              key={c.id}
              className={`sel-dot dot-${c.id}`}
              title={`הדגש ${c.label}`}
              onClick={() => highlightSelection(c.id)}
            />
          ))}
          <span className="sel-sep" />
          <button className="sel-act" onClick={copySelection} title="העתק את הקטע">העתק</button>
          <button className="sel-act" onClick={() => { window.getSelection?.().removeAllRanges(); setSelection(null); }} title="סגור">
            <IconClose size={15} />
          </button>
        </div>
      )}
      {/* Top bar — ReadEra's two-row header: actions above, book title below */}
      <div className={`reader-top ${uiVisible ? '' : 'hidden'}`}>
        <div className="reader-bar-row">
          <button className="icon-btn" onClick={closeBook} title="חזרה (Esc)">
            <IconBack size={22} className="icon-rtl-flip" />
          </button>
          <div className="reader-bar-grow" />
          <button
            className={`icon-btn ${panel === 'search' ? 'active' : ''}`}
            onClick={() => setPanel(panel === 'search' ? null : 'search')}
            title="חיפוש בספר (S)"
          >
            <IconSearch size={21} />
          </button>
          <button
            className={`icon-btn ${panel === 'toc' ? 'active' : ''}`}
            onClick={() => setPanel(panel === 'toc' ? null : 'toc')}
            title="תוכן עניינים (T)"
          >
            <IconToc size={21} />
          </button>
          <button
            className={`icon-btn ${panel === 'highlights' ? 'active' : ''}`}
            onClick={() => setPanel(panel === 'highlights' ? null : 'highlights')}
            title="הדגשות"
          >
            <IconColorLens size={21} />
          </button>
          <button
            className={`icon-btn ${panel === 'settings' ? 'active' : ''}`}
            onClick={() => setPanel(panel === 'settings' ? null : 'settings')}
            title="הגדרות קריאה (A)"
          >
            <IconSettings size={21} />
          </button>
          {fullscreen && (
            <button
              className="icon-btn fullscreen-exit"
              onClick={exitFullscreen}
              title="צא ממסך מלא (Esc)"
              aria-label="צא ממסך מלא"
            >
              <IconFullscreenExit size={21} />
            </button>
          )}
          <div style={{ position: 'relative' }}>
            <button className="icon-btn" onClick={() => setMoreOpen((v) => !v)} title="עוד">
              <IconMore size={21} />
            </button>
            {moreOpen && (
              <>
                <div style={{ position: 'fixed', inset: 0, zIndex: 40 }} onClick={() => setMoreOpen(false)} />
                <div className="row-menu" style={{ top: 'calc(100% + 2px)' }}>
                  <button onClick={() => { setMoreOpen(false); setPanel('bookmarks'); }}>
                    <IconBookmark size={18} /> סימניות ({bookmarks.length})
                  </button>
                  <button onClick={() => { setMoreOpen(false); setPanel('highlights'); }}>
                    <IconColorLens size={18} /> הדגשות ({highlights.length})
                  </button>
                  <button
                    onClick={() => {
                      setMoreOpen(false);
                      addBookmark(book.id, { chapter: currentChapter, scroll: scrollRef.current?.scrollTop || 0, page: pdfPage });
                    }}
                  >
                    <IconBookmarkSolid size={18} /> הוסף סימנייה
                  </button>
                  {!isPdf && (
                    <button onClick={() => { setMoreOpen(false); tts.playing ? stopTts() : speakChapter(currentChapter); }}>
                      <IconTts size={18} /> {tts.playing ? 'עצור הקראה' : 'הקרא בקול'}
                    </button>
                  )}
                  <button
                    onClick={() => {
                      setMoreOpen(false);
                      // Desktop window chrome when the Electron bridge is there,
                      // the browser's own fullscreen when it isn't – never a
                      // button that does nothing.
                      if (fullscreen) exitFullscreen();
                      else toggleFullscreen();
                    }}
                  >
                    {fullscreen
                      ? <><IconFullscreenExit size={18} /> צא ממסך מלא (Esc)</>
                      : <><IconFullscreen size={18} /> מסך מלא</>}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
        <div className="reader-bar-title" title={parsed?.title || book.title}>
          {parsed?.title || book.title}
        </div>
      </div>

      <div className="reader-body">
        {/* Side panel */}
        {panel && (
          <aside className="reader-panel">
            <div className="panel-head">
              <h3>
                {panel === 'toc' && 'תוכן עניינים'}
                {panel === 'search' && 'חיפוש בספר'}
                {panel === 'bookmarks' && 'סימניות'}
                {panel === 'highlights' && 'הדגשות'}
                {panel === 'settings' && 'הגדרות קריאה'}
              </h3>
              <button className="icon-btn" onClick={() => setPanel(null)}><IconClose size={16} /></button>
            </div>

            {panel === 'toc' && (
              <div className="toc-list">
                {isPdf ? (
                  <>
                    <div className="toc-item">
                      <span>עמודים</span>
                      <span className="dim">{parsed.pageCount} עמודים</span>
                    </div>
                    {Array.from({ length: Math.min(parsed.pageCount, 200) }, (_, i) => (
                      <button key={i} className={`toc-item ${pdfPage === i + 1 ? 'active' : ''}`} onClick={() => setPdfPage(i + 1)}>
                        עמוד {i + 1}
                      </button>
                    ))}
                  </>
                ) : (
                  tocItems.map((item, i) => (
                    <button
                      key={item.id || i}
                      className={`toc-item ${currentChapter === i ? 'active' : ''}`}
                      onClick={() => goChapter(i)}
                    >
                      {item.title}
                    </button>
                  ))
                )}
              </div>
            )}

            {panel === 'search' && (
              <div className="search-panel">
                <div className="search-row">
                  <input
                    autoFocus
                    placeholder="חיפוש טקסט…"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && runSearch()}
                  />
                  <button className="btn small primary" onClick={runSearch}>חפש</button>
                </div>
                <div className="search-results">
                  {searchResults.map((r, i) => (
                    <button key={i} className="search-result" onClick={() => { goChapter(r.chapterIndex); setPanel(null); }}>
                      <strong>{r.chapterTitle}</strong>
                      <span>{r.snippet}</span>
                    </button>
                  ))}
                  {searchQuery && searchResults.length === 0 && <p className="dim">לא נמצאו תוצאות</p>}
                </div>
              </div>
            )}

            {panel === 'highlights' && (
              <div className="highlights-list">
                {highlights.length === 0 && (
                  <p className="dim">אין הדגשות עדיין. סמן קטע בטקסט ולחץ על צבע.</p>
                )}
                {highlights.map((h) => (
                  <div key={h.id} className="highlight-item">
                    <button
                      className="highlight-main"
                      onClick={() => { goChapter(h.chapter || 0); setPanel(null); }}
                    >
                      <i className={`hl-dot dot-${h.color || 'yellow'}`} />
                      <span>{shortQuote(h.quote)}</span>
                      <em>פרק {(h.chapter || 0) + 1}</em>
                    </button>
                    <button className="icon-btn" onClick={() => removeHighlight(book.id, h.id)} title="מחק הדגשה">
                      <IconClose size={14} />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {panel === 'bookmarks' && (
              <div className="bookmarks-list">
                {bookmarks.length === 0 && <p className="dim">אין סימניות עדיין. לחץ B כדי להוסיף.</p>}
                {bookmarks.map((bm) => (
                  <div key={bm.id} className="bookmark-item">
                    <button
                      className="bookmark-main"
                      onClick={() => {
                        if (isPdf) setPdfPage(bm.page || 1);
                        else goChapter(bm.chapter || 0);
                        setPanel(null);
                      }}
                    >
                      <strong>{bm.label}</strong>
                      <span>{isPdf ? `עמוד ${bm.page}` : `פרק ${(bm.chapter || 0) + 1}`}</span>
                    </button>
                    <button className="icon-btn" onClick={() => removeBookmark(book.id, bm.id)} title="מחק סימנייה">
                      <IconClose size={14} />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {panel === 'settings' && (
              <div className="reader-settings">
                <div className="rs-head">
                  <span className="rs-head-title">הגדרות קריאה</span>
                  <span className="rs-head-formats">EPUB · FB2 · MOBI · DOC · DOCX · PDF · TXT</span>
                </div>

                <div className="rs-block">
                  <div className="rs-cap">כיוון דפדוף</div>
                  <div className="rs-value-row">
                    <span>{readerSettings.mode === 'scroll' ? 'אנכי' : 'אופקי'}</span>
                    <IconArrowDropDown size={22} />
                    <select value={readerSettings.mode} onChange={(e) => updateReader({ mode: e.target.value })}>
                      <option value="paginated">אופקי</option>
                      <option value="scroll">אנכי</option>
                    </select>
                  </div>
                </div>

                <div className="rs-block">
                  <div className="rs-cap">מצב צבע</div>
                  <div className="rs-value-row">
                    <span>{COLOR_MODES.find((m) => m.id === readerSettings.theme)?.label || 'רגיל'}</span>
                    <IconArrowDropDown size={22} />
                    <select value={readerSettings.theme} onChange={(e) => updateReader({ theme: e.target.value })}>
                      {COLOR_MODES.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                    </select>
                  </div>
                </div>

                <div className="rs-block">
                  <div className="rs-cap">
                    גופן
                    {font.coverage && <span className="rs-cap-note">{coverageLabel(font.coverage)}</span>}
                  </div>
                  <div className="rs-value-row">
                    <span>{font.label}</span>
                    <IconArrowDropDown size={22} />
                    <select value={readerSettings.fontFamily} onChange={(e) => updateReader({ fontFamily: e.target.value })}>
                      {fontList.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.label}{f.coverage ? ` · ${coverageLabel(f.coverage)}` : ''}
                        </option>
                      ))}
                    </select>
                  </div>

                  {font.coverage?.ok && !font.coverage.hebrew && parsed?.direction === 'rtl' && (
                    <p className="rs-warn">
                      <b>אין בגופן הזה עברית.</b> היא מוצגת בגופן אחר, ולכן גופן חדש נראה כמו הקודם.
                      <button className="rs-warn-fix" onClick={() => updateReader({ fontFamily: 'hebrew-serif' })}>החלף לגופן עם עברית</button>
                    </p>
                  )}
                  {font.coverage?.ok && font.coverage.hebrew && !font.coverage.niqqud && readerSettings.niqqud !== false && parsed?.direction === 'rtl' && (
                    <p className="rs-warn">
                      <b>אין בגופן הזה סימני ניקוד.</b> הם יוצגו בגופן אחר ויזוזו מהאותיות.
                      <button className="rs-warn-fix" onClick={() => updateReader({ fontFamily: 'hebrew-serif' })}>החלף לגופן עם ניקוד</button>
                    </p>
                  )}

                  {customFonts.length > 0 && (
                    <div className="rs-fonts">
                      {fontList.filter((f) => f.custom).map((f) => (
                        <div className={`rs-font-row ${f.id === readerSettings.fontFamily ? 'active' : ''}`} key={f.id}>
                          <button
                            className="rs-font-pick"
                            onClick={() => updateReader({ fontFamily: f.id })}
                            title={`הצג את הספר בגופן ${f.label}`}
                          >
                            <span className="rs-font-name">{f.label}</span>
                            <span className="rs-font-cov">{f.coverage ? coverageLabel(f.coverage) : '—'}</span>
                          </button>
                          <button
                            className="rs-font-del"
                            onClick={() => removeAppFont(f.file)}
                            title="מחיקת הגופן מהאפליקציה (הקובץ המקורי במחשב נשאר)"
                            aria-label={`מחק את הגופן ${f.label}`}
                          >
                            <IconTrash size={16} />
                          </button>
                        </div>
                      ))}
                      <button className="rs-font-add" onClick={() => addAppFonts()}>
                        <IconPlus size={15} /> הוספת גופן
                      </button>
                    </div>
                  )}
                </div>

                <div className="rs-block">
                  <div className="rs-cap">גודל גופן</div>
                  <div className="rs-step">
                    <button onClick={() => updateReader({ fontSize: Math.max(12, readerSettings.fontSize - 1) })} title="הקטן">
                      <IconRemoveCircleOutline size={24} />
                    </button>
                    <em>{readerSettings.fontSize}</em>
                    <button onClick={() => updateReader({ fontSize: Math.min(32, readerSettings.fontSize + 1) })} title="הגדל">
                      <IconAddCircleOutline size={24} />
                    </button>
                  </div>
                </div>

                <div className="rs-block">
                  <div className="rs-cap">עובי גופן</div>
                  <input
                    type="range"
                    min="300"
                    max="700"
                    step="100"
                    value={readerSettings.fontWeight || 400}
                    style={{ '--pct': `${(((readerSettings.fontWeight || 400) - 300) / 400) * 100}%` }}
                    onChange={(e) => updateReader({ fontWeight: Number(e.target.value) })}
                  />
                </div>

                <div className="rs-block">
                  <div className="rs-cap">ריווח שורות</div>
                  <div className="rs-step">
                    <button
                      onClick={() => updateReader({ lineHeight: Math.max(1.2, Number((readerSettings.lineHeight - 0.1).toFixed(1))) })}
                      title="הקטן"
                    >
                      <IconRemoveCircleOutline size={24} />
                    </button>
                    <em>{Math.round((readerSettings.lineHeight / 1.7) * 100)}%</em>
                    <button
                      onClick={() => updateReader({ lineHeight: Math.min(2.4, Number((readerSettings.lineHeight + 0.1).toFixed(1))) })}
                      title="הגדל"
                    >
                      <IconAddCircleOutline size={24} />
                    </button>
                  </div>
                </div>

                <div className="rs-block">
                  <div className="rs-cap">יישור טקסט</div>
                  <div className="rs-value-row">
                    <span>{readerSettings.justify ? 'מיושר לשני הצדדים' : 'טבעי'}</span>
                    <IconArrowDropDown size={22} />
                    <select
                      value={readerSettings.justify ? 'justify' : 'natural'}
                      onChange={(e) => updateReader({ justify: e.target.value === 'justify' })}
                    >
                      <option value="justify">מיושר לשני הצדדים</option>
                      <option value="natural">טבעי</option>
                    </select>
                  </div>
                </div>

                <div className="rs-block">
                  <div className="rs-cap">שולי עמוד</div>
                  <input
                    type="range"
                    min="0"
                    max="120"
                    step="4"
                    value={readerSettings.margins}
                    style={{ '--pct': `${(readerSettings.margins / 120) * 100}%` }}
                    onChange={(e) => updateReader({ margins: Number(e.target.value) })}
                  />
                </div>

                <div className="rs-block switch">
                  <span>עיצוב הספר (גדלים, נטיות, מרכוז)</span>
                  <label className="rs-switch">
                    <input
                      type="checkbox"
                      checked={readerSettings.bookStyles !== false}
                      onChange={(e) => updateReader({ bookStyles: e.target.checked })}
                    />
                    <i />
                  </label>
                </div>

                <div className="rs-block switch">
                  <span>מקפים אוטומטיים</span>
                  <label className="rs-switch">
                    <input
                      type="checkbox"
                      checked={readerSettings.hyphenation}
                      onChange={(e) => updateReader({ hyphenation: e.target.checked })}
                    />
                    <i />
                  </label>
                </div>

                <div className="rs-block switch">
                  <span>ניקוד</span>
                  <label className="rs-switch">
                    <input
                      type="checkbox"
                      checked={readerSettings.niqqud}
                      onChange={(e) => updateReader({ niqqud: e.target.checked })}
                    />
                    <i />
                  </label>
                </div>

                <div className="rs-block switch">
                  <span>קריאה אוטומטית</span>
                  <label className="rs-switch">
                    <input
                      type="checkbox"
                      checked={Boolean(readerSettings.autoScroll)}
                      onChange={toggleAutoScroll}
                    />
                    <i />
                  </label>
                </div>

                {/* The speed is set here whether or not reading is running, so
                    it can be chosen before starting. */}
                <div className="rs-block">
                  <div className="rs-cap">
                    מהירות קריאה אוטומטית
                    <span className="rs-cap-value">
                      {(readerSettings.autoScrollSpeed ?? 20) <= 12 ? 'איטית'
                        : (readerSettings.autoScrollSpeed ?? 20) >= 45 ? 'מהירה'
                          : 'בינונית'}
                    </span>
                  </div>
                  <input
                    type="range"
                    min="5"
                    max="60"
                    step="5"
                    value={readerSettings.autoScrollSpeed ?? 20}
                    style={{ '--pct': `${(((readerSettings.autoScrollSpeed ?? 20) - 5) / 55) * 100}%` }}
                    onChange={(e) => updateReader({ autoScrollSpeed: Number(e.target.value) })}
                  />
                </div>

                <div className="rs-block switch">
                  <span>הקראה בקול</span>
                  <label className="rs-switch">
                    <input
                      type="checkbox"
                      checked={Boolean(tts.playing)}
                      onChange={() => (tts.playing ? stopTts() : speakChapter(currentChapter))}
                    />
                    <i />
                  </label>
                </div>

                <button className="rs-general" onClick={() => { closeBook(); setState({ view: 'settings' }); }}>
                  הגדרות כלליות
                </button>
              </div>
            )}
          </aside>
        )}

        {/* Content */}
        <div className="reader-content">
          {loading && (
            <div className="reader-loading">
              <div className="spinner" />
              <p>טוען את הספר…</p>
            </div>
          )}
          {error && (
            <div className="reader-error">
              <h2>לא ניתן לפתוח את הספר</h2>
              <p>{error}</p>
              <button className="btn primary" onClick={closeBook}>חזרה לספרייה</button>
            </div>
          )}
          {!loading && !error && isPdf && (
            <div className="pdf-reader">
              <div className="pdf-toolbar">
                <button className="icon-btn" onClick={() => setPdfPage((p) => Math.max(1, p - 1))}>‹</button>
                <span>עמוד {pdfPage} / {parsed.pageCount}</span>
                <button className="icon-btn" onClick={() => setPdfPage((p) => Math.min(parsed.pageCount, p + 1))}>›</button>
                <span className="sep" />
                <button className="icon-btn" onClick={() => setPdfZoom((z) => Math.max(0.5, z - 0.25))}><IconZoomOut size={17} /></button>
                <span>{Math.round(pdfZoom * 100)}%</span>
                <button className="icon-btn" onClick={() => setPdfZoom((z) => Math.min(4, z + 0.25))}><IconZoomIn size={17} /></button>
                <input
                  type="range"
                  min="1"
                  max={parsed.pageCount}
                  value={pdfPage}
                  onChange={(e) => setPdfPage(Number(e.target.value))}
                  className="pdf-slider"
                />
              </div>
              <div className="pdf-canvas-wrap">
                <canvas ref={pdfCanvasRef} className="pdf-canvas" />
              </div>
            </div>
          )}
          {!loading && !error && !isPdf && parsed && (
            <div
              ref={scrollRef}
              className={`book-scroll ${readerSettings.justify ? 'justify' : ''} ${readerSettings.hyphenation ? 'hyphen' : ''} ${paged ? 'pages' : ''} ${readerSettings.fontFamily === 'book' ? 'book-font' : ''} ${positioned ? '' : 'pending'}`}
              dir={parsed.direction || 'rtl'}
              onScroll={paged ? undefined : onScroll}
              onWheel={paged ? onPagedWheel : undefined}
              onMouseUp={captureSelection}
              onTouchEnd={captureSelection}
              onClick={(e) => { pokeUi(e); onContentClick(e); }}
            >
              {/* The book's own typography – a word larger than its sentence,
                  italics, a centred chapter number, its embedded fonts. */}
              {parsed.bookCss && readerSettings.bookStyles !== false && (
                <style dangerouslySetInnerHTML={{ __html: parsed.bookCss }} />
              )}
              {paged ? (
                <div className="book-pages-clip" ref={clipRef}>
                  <div
                    className="book-pages-flow"
                    ref={flowRef}
                    style={{ '--page-width': `${pageWidth || 900}px` }}
                  >
                    <div className="book-page">
                      {renderedChapters.map((ch, i) => (
                        <section
                          key={ch.id || i}
                          ref={(el) => { chapterRefs.current[i] = el; }}
                          className="book-chapter"
                          data-chapter={i}
                        >
                          <div dangerouslySetInnerHTML={{ __html: ch.html }} />
                        </section>
                      ))}
                      <div className="book-end">
                        <p>— סוף הספר —</p>
                        <p className="dim">{parsed.chapters.length} פרקים · {percent}% נקראו</p>
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="book-page">
                  {renderedChapters.map((ch, i) => (
                    <section
                      key={ch.id || i}
                      ref={(el) => { chapterRefs.current[i] = el; }}
                      className="book-chapter"
                      data-chapter={i}
                    >
                      <div dangerouslySetInnerHTML={{ __html: ch.html }} />
                    </section>
                  ))}
                  <div className="book-end">
                    <p>— סוף הספר —</p>
                    <p className="dim">{parsed.chapters.length} פרקים · {percent}% נקראו</p>
                  </div>
                </div>
              )}
              {paged && (
                <>
                  <button
                    className="page-turn next"
                    onClick={() => turnPage(1)}
                    title={`העמוד הבא (${nextArrow})`}
                    aria-label="העמוד הבא"
                    disabled={pageIdx >= pageTotal - 1}
                  >
                    <IconChevronLeft size={26} />
                  </button>
                  <button
                    className="page-turn prev"
                    onClick={() => turnPage(-1)}
                    title={`העמוד הקודם (${prevArrow})`}
                    aria-label="העמוד הקודם"
                    disabled={pageIdx === 0}
                  >
                    <IconChevron size={26} />
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Bottom bar — "2 מתוך 3" plus the progress line, like Readera */}
      <div className={`reader-bottom ${uiVisible ? '' : 'hidden'}`}>
        <span className="page-label">
          {isPdf
            ? `${pdfPage} מתוך ${parsed?.pageCount || '?'}`
            : paged
              ? `${Math.min(pageIdx + 1, pageTotal)} מתוך ${pageTotal}`
              : `${pageInfo.page} מתוך ${pageInfo.pages}`}
        </span>
        <div className="reader-progress">
          <SeekBar
            value={percent}
            ticks={ticks}
            onSeek={seekTo}
            labelAt={seekLabel}
            ariaLabel="התקדמות בספר — גררו כדי לדלג"
          />
          <span className="page-label dim" style={{ color: 'rgba(255,255,255,.8)' }}>{percent}%</span>
        </div>
        {paged && (
          <>
            <button
              className="icon-btn"
              onClick={() => turnPage(-1)}
              disabled={pageIdx === 0}
              title={`העמוד הקודם (${prevArrow})`}
            >
              <IconChevron size={20} />
            </button>
            <button
              className="icon-btn"
              onClick={() => turnPage(1)}
              disabled={pageIdx >= pageTotal - 1}
              title={`העמוד הבא (${nextArrow})`}
            >
              <IconChevronLeft size={20} />
            </button>
          </>
        )}
        <button
          className={`icon-btn ${readerSettings.autoScroll ? 'active' : ''}`}
          onClick={toggleAutoScroll}
          title={paged ? 'קריאה אוטומטית – עוברת לגלילה אנכית (P)' : 'קריאה אוטומטית (P)'}
        >
          {readerSettings.autoScroll ? <IconPause size={20} /> : <IconPlay size={20} />}
        </button>
        <button
          className="icon-btn"
          onClick={() => addBookmark(book.id, { chapter: currentChapter, scroll: scrollRef.current?.scrollTop || 0, page: pdfPage })}
          title="הוסף סימנייה (B)"
        >
          <IconBookmark size={20} filled={bookmarks.length > 0} />
        </button>
        <button
          className={`icon-btn ${panel === 'toc' ? 'active' : ''}`}
          onClick={() => setPanel(panel === 'toc' ? null : 'toc')}
          title="תוכן עניינים (T)"
        >
          <IconToc size={20} />
        </button>
      </div>
    </div>
  );
}
