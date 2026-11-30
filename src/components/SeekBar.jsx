import React, { useCallback, useRef, useState } from 'react';

/**
 * Which part of the bar a pointer is over, 0..1. RTL flips it, because the
 * reader runs right-to-left: the start of the book is at the right edge.
 */
export function fractionAt(node, clientX) {
  if (!node) return null;
  const rect = node.getBoundingClientRect();
  if (!rect.width) return null;
  if (!Number.isFinite(clientX)) return null;
  const raw = (clientX - rect.left) / rect.width;
  if (!Number.isFinite(raw)) return null;
  let direction = 'ltr';
  try {
    direction = window.getComputedStyle(node).direction || 'ltr';
  } catch {
    direction = 'ltr';
  }
  const value = direction === 'rtl' ? 1 - raw : raw;
  return Math.min(1, Math.max(0, value));
}

/**
 * Progress bar that is also a scrubber: drag it, tap it, or use the arrow keys
 * to jump. Chapter starts are drawn as ticks, and while dragging a bubble says
 * where you are about to land ("פרק 3 · עמוד 7 מתוך 214").
 */
export default function SeekBar({
  value = 0,
  ticks = [],
  onSeek,
  labelAt,
  ariaLabel = 'התקדמות בקריאה',
  className = '',
}) {
  const railRef = useRef(null);
  const [dragging, setDragging] = useState(false);
  const [hover, setHover] = useState(null);

  const pct = Math.min(100, Math.max(0, value));

  const apply = useCallback((fraction) => {
    if (fraction == null) return;
    onSeek?.(fraction);
  }, [onSeek]);

  const onPointerDown = (event) => {
    if (event.button != null && event.button !== 0) return;
    event.preventDefault();
    try {
      railRef.current?.setPointerCapture?.(event.pointerId);
    } catch { /* pointer capture is a nicety */ }
    setDragging(true);
    const fraction = fractionAt(railRef.current, event.clientX);
    setHover(fraction);
    apply(fraction);
  };

  const onPointerMove = (event) => {
    const fraction = fractionAt(railRef.current, event.clientX);
    if (dragging) {
      setHover(fraction);
      apply(fraction);
      return;
    }
    setHover(fraction);
  };

  const endDrag = (event) => {
    if (!dragging) return;
    setDragging(false);
    try {
      railRef.current?.releasePointerCapture?.(event.pointerId);
    } catch { /* already released */ }
    setHover(null);
    onPointerMove(event);
    // A mouse user who just dragged the bar means "carry on reading", not
    // "give every arrow key to the slider": hand the keyboard back.
    try { railRef.current?.blur?.(); } catch { /* nothing to blur */ }
  };

  const onKeyDown = (event) => {
    // The bar only sees the arrows when it was reached with Tab. It stops the
    // event so the reader does not also turn a page on the same press.
    if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return;
    event.stopPropagation();
    const step = event.shiftKey ? 0.1 : 0.02;
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      apply(pct / 100 + (document.documentElement.dir === 'rtl' ? -step : step));
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      apply(pct / 100 + (document.documentElement.dir === 'rtl' ? step : -step));
    } else if (event.key === 'Home') {
      event.preventDefault();
      apply(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      apply(1);
    }
  };

  const bubble = hover != null && labelAt ? labelAt(hover) : '';

  return (
    <div
      ref={railRef}
      className={`seek ${dragging ? 'dragging' : ''} ${className}`.trim()}
      role="slider"
      tabIndex={0}
      aria-label={ariaLabel}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pct)}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onPointerLeave={() => { if (!dragging) setHover(null); }}
      onKeyDown={onKeyDown}
    >
      <div className="seek-rail">
        <span className="seek-fill" style={{ width: `${pct}%` }}>
          <i className="seek-thumb" aria-hidden="true" />
        </span>
        {ticks.map((tick, i) => (
          <i
            key={`${tick.label}-${i}`}
            className="seek-tick"
            style={{ insetInlineStart: `${tick.at}%` }}
            title={tick.label}
            aria-hidden="true"
          />
        ))}
      </div>
      {bubble && (
        <span
          className="seek-bubble"
          style={{ insetInlineStart: `${(hover ?? 0) * 100}%` }}
          aria-hidden="true"
        >
          {bubble}
        </span>
      )}
    </div>
  );
}
