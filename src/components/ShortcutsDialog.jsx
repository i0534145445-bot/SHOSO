import React from 'react';
import { IconClose } from '../lib/icons.jsx';

export const SHORTCUTS = [
  ['/', 'חיפוש'],
  ['Ctrl + O', 'ייבוא ספרים'],
  ['Esc', 'יציאה ממסך מלא / סגירה / ניקוי חיפוש'],
  ['F1', 'חלון קיצורים זה'],
  ['בקורא: החץ הקדמי (← בעברית, → באנגלית)', 'העמוד הבא / מסך למטה'],
  ['בקורא: החץ האחורי', 'העמוד הקודם / מסך למעלה'],
  ['בקורא: ↑ ↓', 'שורה־שתיים למעלה/למטה (ובדפדוף — עמוד)'],
  ['בקורא: PgUp / PgDn / Space', 'עמוד קודם / הבא'],
  ['בקורא: Ctrl + חץ', 'פרק קודם / הבא'],
  ['בקורא: Home / End', 'תחילת הספר / סוף הספר'],
  ['בקורא: B', 'סימנייה'],
  ['בקורא: P', 'קריאה אוטומטית'],
  ['בקורא: F', 'כניסה ויציאה ממסך מלא'],
  ['בקורא: T', 'תוכן עניינים'],
  ['בקורא: S', 'חיפוש בספר'],
  ['בקורא: A', 'הגדרות קריאה'],
  ['בספר אקראי: → / ←', 'שמירה ל״לקריאה״ / דילוג לכרטיס הבא'],
  ['בספר אקראי: Enter', 'פתיחת הספר שעל הכרטיס'],
  ['בפס ההתקדמות (אחרי Tab)', 'חצים מזיזים 2%, Shift+חץ 10%, Home/End'],
];

export default function ShortcutsDialog({ onClose }) {
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>קיצורי מקלדת</h2>
          <button className="icon-btn" onClick={onClose}><IconClose size={18} /></button>
        </div>
        <table className="shortcuts-table">
          <tbody>
            {SHORTCUTS.map(([key, desc]) => (
              <tr key={key}>
                <td><kbd>{key}</kbd></td>
                <td>{desc}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
