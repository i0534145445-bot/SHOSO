import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './components/App.jsx';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import { bootstrap } from './lib/store.js';
import { logError } from './lib/platform.js';
import './lib/fonts.js';
import './styles.css';

// Render immediately (empty library) and hydrate from disk in the background so
// the window never shows a blank screen while the library loads.
createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
);

// A real, measurable benchmark needs to hand the app a big library, and the
// screenshot run needs to seed a font list on a machine with no font folder.
// The hook only exists when the page is opened with ?bench=1 or ?debug=1.
const search = new URLSearchParams(window.location.search);
if (search.has('bench') || search.has('debug')) {
  import('./lib/store.js').then((store) => {
    window.shosoDebug = {
      setState: store.setState,
      getState: store.getState,
      setView: store.setView,
      filteredBooks: store.filteredBooks,
      updateReader: store.updateReader,
    };
  });
}

bootstrap().catch((err) => {
  // eslint-disable-next-line no-console
  console.error('SHOSO Books bootstrap failed', err);
});

/* Errors that never reach React (an event handler, a promise, a failed import)
   would otherwise only show up as a broken screen. They are written to the log
   file the app can open from Settings, with the same message deduplicated so a
   repeated render error cannot grow the file without limit. */
const seen = new Set();
const report = (source, err) => {
  const message = (err && err.message) || (typeof err === 'string' ? err : JSON.stringify(err));
  const key = `${source}:${message}`;
  if (seen.has(key)) return;
  seen.add(key);
  logError({ source, message, stack: (err && err.stack) || '' });
};
window.addEventListener('error', (event) => report('window', event.error || event.message));
window.addEventListener('unhandledrejection', (event) => report('promise', event.reason));
