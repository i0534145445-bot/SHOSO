import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  useStore, bookById, setView, openBook, openBookDetails, toggleToRead, toast,
} from '../lib/store.js';
import { describeBook, cachedDescription, readingMinutes } from '../lib/description.js';
import { shuffledIds } from '../lib/random.js';
import { colorFromString } from '../lib/format.js';
import Cover from '../components/Cover.jsx';
import {
  IconCasino, IconShuffle, IconBook, IconThumbUp, IconThumbDown, IconInfo,
  IconCheck, IconSwipe, IconBookmarkSolid,
} from '../lib/icons.jsx';

/**
 * "ספר אקראי" – one book at a time, like a deck of cards: the cover, the
 * book's own annotation, and a decision. Dragging right saves it to "לקריאה",
 * dragging left moves on, and a click opens the book. The deck is a seeded
 * shuffle of the whole library, so every book shows up exactly once and the
 * "ערבב מחדש" button deals a new order.
 */

const SWIPE_AT = 96; // px before a drag counts as a decision
const FLY_MS = 190;
const EMPTY = { dx: 0, dy: 0, dir: null, flying: false };

export default function RandomView() {
  const books = useStore((s) => s.books);
  const trash = useStore((s) => s.trash);
  const toRead = useStore((s) => s.toRead);
  const progress = useStore((s) => s.progress);

  const [onlyUnread, setOnlyUnread] = useState(true);
  const [seed, setSeed] = useState(() => Math.floor(Math.random() * 1e9));
  const [pos, setPos] = useState(0);
  const [motion, setMotion] = useState(EMPTY);
  const [descriptions, setDescriptions] = useState({});

  const dragStart = useRef(null);
  const dxRef = useRef(0);
  const timer = useRef(0);
  const asked = useRef(new Set());

  useEffect(() => () => clearTimeout(timer.current), []);

  const finished = useCallback((id) => {
    const p = progress?.[id];
    return Boolean(p && (p.finished || (p.percent || 0) >= 100));
  }, [progress]);

  const pool = useMemo(() => {
    const hidden = new Set(trash || []);
    const visible = (books || []).filter((b) => b && b.id && !hidden.has(b.id));
    const unread = visible.filter((b) => !finished(b.id));
    // Nothing left unread? Show the whole library instead of an empty deck.
    const list = onlyUnread && unread.length ? unread : visible;
    return shuffledIds(list.map((b) => b.id), seed);
  }, [books, trash, onlyUnread, seed, finished]);

  const poolKey = pool.join('|');
  useEffect(() => {
    setPos(0);
    setMotion(EMPTY);
    asked.current = new Set();
  }, [poolKey]);

  const frontId = pool[pos] || null;
  const book = bookById(frontId);
  const seen = Math.min(pos + (book ? 1 : 0), pool.length);

  // The book's own annotation, read from the file; the next two cards are
  // prefetched so a swipe never waits.
  useEffect(() => {
    let alive = true;
    [pool[pos], pool[pos + 1], pool[pos + 2]].filter(Boolean).forEach((id) => {
      if (asked.current.has(id)) return;
      asked.current.add(id);
      const cached = cachedDescription(id);
      if (cached) {
        setDescriptions((d) => (d[id] === undefined ? { ...d, [id]: cached.description || '' } : d));
        return;
      }
      const target = bookById(id);
      if (!target) return;
      describeBook(target)
        .then((info) => {
          if (!alive) return;
          setDescriptions((d) => (d[id] === undefined ? { ...d, [id]: info?.description || '' } : d));
        })
        .catch(() => {
          if (alive) setDescriptions((d) => (d[id] === undefined ? { ...d, [id]: '' } : d));
        });
    });
    return () => { alive = false; };
  }, [pool, pos]);

  const reshuffle = useCallback(() => {
    setSeed(Math.floor(Math.random() * 1e9));
    setPos(0);
    setMotion(EMPTY);
  }, []);

  const commit = useCallback((dir) => {
    const id = pool[pos];
    clearTimeout(timer.current);
    setMotion(EMPTY);
    setPos((p) => p + 1);
    if (!id) return;
    if (dir === 'save') {
      const target = bookById(id);
      if (toRead.includes(id)) {
        toast(`"${target?.title || 'הספר'}" כבר ברשימת "לקריאה"`, 'info');
      } else {
        toggleToRead(id);
        toast(`"${target?.title || 'הספר'}" נשמר ל"לקריאה"`, 'success');
      }
    }
  }, [pool, pos, toRead]);

  const fly = useCallback((dir) => {
    setMotion({ dx: dir === 'save' ? 760 : -760, dy: 0, dir, flying: true });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => commit(dir), FLY_MS);
  }, [commit]);

  const read = useCallback(() => {
    if (!book) return;
    openBook(book.id);
  }, [book]);

  useEffect(() => {
    const onKey = (event) => {
      const el = event.target;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === 'ArrowRight') { event.preventDefault(); fly('save'); }
      else if (event.key === 'ArrowLeft') { event.preventDefault(); fly('skip'); }
      else if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); read(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fly, read]);

  /* ---------------- drag to decide ---------------- */

  const onPointerDown = (event) => {
    if (motion.flying || !book) return;
    if (event.button != null && event.button !== 0) return;
    dragStart.current = { x: event.clientX, y: event.clientY };
    dxRef.current = 0;
    setMotion(EMPTY);
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch { /* capture is a nicety */ }
  };

  const onPointerMove = (event) => {
    const start = dragStart.current;
    if (!start) return;
    dxRef.current = event.clientX - start.x;
    setMotion({ dx: dxRef.current, dy: event.clientY - start.y, dir: null, flying: false });
  };

  const onPointerUp = (event) => {
    if (!dragStart.current) return;
    dragStart.current = null;
    try {
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    } catch { /* already released */ }
    const dx = dxRef.current;
    dxRef.current = 0;
    if (Math.abs(dx) > SWIPE_AT) fly(dx > 0 ? 'save' : 'skip');
    else setMotion(EMPTY);
  };

  /* ---------------- render ---------------- */

  if (!books || !books.length) {
    return (
      <div className="empty-state">
        <div className="empty-icon"><IconCasino size={52} /></div>
        <h2>אין עדיין ספרים לחלק</h2>
        <p>מוסיפים ספרים לספרייה, ואז הכרטיסייה תתחיל לחלק ספר אקראי עם תמונה ותיאור.</p>
        <button className="btn primary" onClick={() => setView('books')}>לספרייה</button>
      </div>
    );
  }

  const cards = pool.slice(pos, pos + 3).reverse(); // back first, the front card last
  const description = frontId ? descriptions[frontId] : '';
  const percent = frontId ? Math.round(Number(progress?.[frontId]?.percent) || 0) : 0;
  const minutes = readingMinutes(book?.wordCount);

  const cardStyle = (depth) => {
    if (depth > 0) return undefined;
    const rotate = motion.dx / 22;
    const dragging = Boolean(dragStart.current) && !motion.flying;
    return {
      transform: `translate(${motion.dx}px, ${motion.dy}px) rotate(${rotate}deg)`,
      transition: dragging ? 'none' : `transform ${FLY_MS}ms ease, opacity ${FLY_MS}ms ease`,
      opacity: motion.flying ? 0 : 1,
    };
  };

  return (
    <div className="random-view">
      <header className="random-head">
        <div className="random-head-text">
          <h1><IconCasino size={22} /> ספר אקראי</h1>
          <p>
            כרטיס אחד בכל פעם — תמונה ותיאור. גוררים <b>ימינה</b> כדי לשמור ל"לקריאה",
            <b> שמאלה</b> כדי לדלג, ולחיצה פותחת את הספר.
          </p>
        </div>
        <div className="random-head-actions">
          <label className="random-filter" title="דלג על ספרים שכבר סיימת">
            <input
              type="checkbox"
              checked={onlyUnread}
              onChange={(e) => setOnlyUnread(e.target.checked)}
            />
            <span>רק ספרים שלא קראתי</span>
          </label>
          <button className="btn ghost" onClick={reshuffle} title="ערבוב חדש של כל הספרייה">
            <IconShuffle size={16} /> ערבב מחדש
          </button>
        </div>
      </header>

      {book ? (
        <>
          <div className="random-deck">
            {cards.map((id, i) => {
              const depth = cards.length - 1 - i;
              const card = bookById(id);
              if (!card) return null;
              const isFront = depth === 0;
              const hue = colorFromString(card.title);
              const cardPercent = Math.round(Number(progress?.[id]?.percent) || 0);
              return (
                <article
                  key={id}
                  className={`random-card depth-${depth}${isFront ? ' front' : ''}`}
                  style={isFront ? cardStyle(0) : undefined}
                  aria-hidden={isFront ? undefined : 'true'}
                  onPointerDown={isFront ? onPointerDown : undefined}
                  onPointerMove={isFront ? onPointerMove : undefined}
                  onPointerUp={isFront ? onPointerUp : undefined}
                  onPointerCancel={isFront ? onPointerUp : undefined}
                >
                  <div
                    className="random-hero"
                    style={{ background: `radial-gradient(120% 100% at 70% 0%, hsl(${hue} 45% 26%) 0%, #10262e 62%, #0b1d24 100%)` }}
                  >
                    <div className="random-cover"><Cover book={card} size="md" /></div>
                  </div>

                  <div className="random-info">
                    <h2 className="random-title" title={card.title}>{card.title}</h2>
                    <p className="random-author">{card.author || 'מחבר לא ידוע'}</p>
                    <div className="random-chips">
                      {card.format ? <span className="random-chip">{card.format}</span> : null}
                      {card.genres?.[0] ? <span className="random-chip">{card.genres[0]}</span> : null}
                      {minutes ? <span className="random-chip">{minutes} דק׳ קריאה</span> : null}
                      {cardPercent > 0 ? (
                        <span className="random-chip accent">{cardPercent}% נקראו</span>
                      ) : null}
                    </div>
                    {isFront ? (
                      <p className={`random-desc${description ? '' : ' empty'}`}>
                        {description
                          ? description
                          : descriptions[id] === ''
                            ? 'לקובץ הזה אין תיאור מובנה. אפשר לפתוח ולקרוא — הפרק הראשון זמין מיד.'
                            : 'טוען את תיאור הספר…'}
                      </p>
                    ) : null}
                  </div>

                  {isFront && (
                    <>
                      <span
                        className="random-stamp save"
                        style={{ opacity: Math.max(0, Math.min(1, motion.dx / SWIPE_AT)) }}
                      >לקריאה</span>
                      <span
                        className="random-stamp skip"
                        style={{ opacity: Math.max(0, Math.min(1, -motion.dx / SWIPE_AT)) }}
                      >דלג</span>
                    </>
                  )}
                </article>
              );
            })}
          </div>

          {/* In a RTL row "save" sits on the right, the side the card is dragged to. */}
          <div className="random-actions">
            <button className="random-act save" onClick={() => fly('save')} title="שמור ל״לקריאה״ (חץ ימינה)">
              <IconThumbUp size={22} />
              <span>לקריאה</span>
            </button>
            <button className="random-act read" onClick={read} title="קרא עכשיו (Enter)">
              <IconBook size={22} />
              <span>קרא עכשיו</span>
            </button>
            <button className="random-act skip" onClick={() => fly('skip')} title="דלג (חץ שמאלה)">
              <IconThumbDown size={22} />
              <span>דלג</span>
            </button>
          </div>

          <div className="random-foot">
            <span className="dim">כרטיס {seen} מתוך {pool.length}</span>
            <button className="link-btn" onClick={() => openBookDetails(book.id)} title="כל הפרטים על הספר">
              <IconInfo size={14} /> כל הפרטים
            </button>
            <span className="random-hint"><IconSwipe size={14} /> גוררים את הכרטיס</span>
          </div>
        </>
      ) : (
        <div className="random-done">
          <div className="random-done-icon"><IconCheck size={42} /></div>
          <h2>עברת על כל הספרייה</h2>
          <p>
            {pool.length
              ? `עברת על ${pool.length} כרטיסים. אפשר לערבב מחדש, או לשנות את הסינון כדי לראות גם ספרים שכבר קראת.`
              : 'אין ספרים שמתאימים לסינון הנוכחי.'}
          </p>
          <div className="random-done-actions">
            <button className="btn primary" onClick={reshuffle}>
              <IconShuffle size={16} /> ערבב מחדש
            </button>
            <button className="btn ghost" onClick={() => setView('toread')}>
              <IconBookmarkSolid size={16} /> מה ששמרתי
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
