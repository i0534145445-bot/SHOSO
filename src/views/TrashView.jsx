import React from 'react';
import { useStore, restoreBook, purgeBook } from '../lib/store.js';
import { formatSize } from '../lib/format.js';
import { IconTrash, IconRestore } from '../lib/icons.jsx';
import Cover from '../components/Cover.jsx';

/** Readera's "Trash" — removed books can be restored or deleted for good. */
export default function TrashView() {
  const trash = useStore((s) => s.trash);

  if (!trash.length) {
    return (
      <div className="empty-state">
        <div className="empty-icon"><IconTrash size={52} /></div>
        <h2>האשפה ריקה</h2>
        <p>
          ספרים שתסיר מהספרייה יופיעו כאן וניתן יהיה לשחזר אותם — כולל מקום הקריאה,
          הסימניות וההדגשות. הקבצים עצמם נשארים במחשב ולא נמחקים.
        </p>
      </div>
    );
  }

  return (
    <div>
      <div className="toolbar">
        <span className="dim small">
          {trash.length} ספרים באשפה · הקבצים במחשב לא נמחקו
        </span>
        <button
          className="btn ghost small danger"
          title="הרשומות יימחקו מהאפליקציה; קובצי הספרים יישארו במקומם"
          onClick={() => purgeBook()}
        >
          רוקן אשפה
        </button>
      </div>
      <div className="book-list">
        {trash.map((book) => (
          <article key={book.id} className="book-row">
            <div className="row-cover"><Cover book={book} size="sm" /></div>
            <div className="row-main">
              <h3>{book.title}</h3>
              <p>{book.author || 'מחבר לא ידוע'}</p>
              <p className="row-format">{book.format}{book.size ? `, ${formatSize(book.size)}` : ''}</p>
              <div className="row-rail" style={{ visibility: 'hidden' }} />
              <div className="row-actions" style={{ justifyContent: 'flex-end', gap: 6 }}>
                <button className="icon-btn" title="שחזר" onClick={() => restoreBook(book.id)}>
                  <IconRestore size={19} />
                </button>
                <button className="icon-btn" title="הסר לצמיתות מהספרייה (הקובץ נשאר במחשב)" onClick={() => purgeBook(book.id)}>
                  <IconTrash size={19} />
                </button>
              </div>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
