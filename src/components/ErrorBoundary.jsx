import React from 'react';
import { logError, openLogFile } from '../lib/platform.js';
import { IconClose } from '../lib/icons.jsx';

/**
 * A render error used to leave a blank white window – the app looked crashed and
 * the only way out was the Task Manager. This keeps the shell alive, says what
 * happened in plain Hebrew, and writes the details to the log file so the next
 * report can point at the real cause.
 */
export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null, copied: false };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    logError({
      source: 'react',
      message: error && error.message ? error.message : String(error),
      stack: `${error && error.stack ? error.stack : ''}\n${info && info.componentStack ? info.componentStack : ''}`,
    });
  }

  retry = () => {
    this.setState({ error: null });
  };

  reload = () => {
    window.location.reload();
  };

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <div className="crash-screen" dir="rtl">
        <div className="crash-card">
          <div className="crash-icon"><IconClose size={26} /></div>
          <h1>משהו נשבר במסך הזה</h1>
          <p>
            האפליקציה עצמה ממשיכה לרוץ והספרייה שלך לא נפגעה. אפשר לנסות שוב, ואם זה חוזר —
            הפרטים נשמרו ביומן השגיאות ואפשר לשלוח אותם.
          </p>
          <pre className="crash-details">{String(error.message || error)}</pre>
          <div className="crash-actions">
            <button className="btn primary" onClick={this.retry}>נסה שוב</button>
            <button className="btn ghost" onClick={this.reload}>טען מחדש את האפליקציה</button>
            <button className="btn ghost" onClick={() => { openLogFile().catch(() => {}); }}>
              פתח יומן שגיאות
            </button>
          </div>
        </div>
      </div>
    );
  }
}
