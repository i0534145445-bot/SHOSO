import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/react';
import React from 'react';
import { readFileSync } from 'node:fs';

/**
 * "It crashes" used to mean a white window with no message and no way back, and
 * nothing on disk to look at afterwards. Now a render error shows a Hebrew
 * screen with a retry, the details are written to crash.log in the app's data
 * folder, and the shell restarts a dead renderer once.
 */

vi.mock('../src/lib/platform.js', () => ({
  logError: vi.fn(),
  openLogFile: vi.fn(async () => ''),
  isDesktop: true,
  appInfo: { desktop: true, userData: 'C:/data', portable: false },
}));

import ErrorBoundary from '../src/components/ErrorBoundary.jsx';
import { logError, openLogFile } from '../src/lib/platform.js';

function Bomb({ explode }) {
  if (explode) throw new Error('render blew up');
  return <p>ok</p>;
}

let spy;
beforeEach(() => {
  vi.clearAllMocks();
  spy = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { cleanup(); spy.mockRestore(); });

describe('a broken screen is not a dead app', () => {
  it('shows what happened instead of a blank window, and logs it', () => {
    const { getByText } = render(
      <ErrorBoundary><Bomb explode /></ErrorBoundary>,
    );
    expect(getByText('משהו נשבר במסך הזה')).toBeTruthy();
    expect(getByText('render blew up')).toBeTruthy();
    expect(logError).toHaveBeenCalled();
    const payload = logError.mock.calls[0][0];
    expect(payload.source).toBe('react');
    expect(payload.message).toBe('render blew up');
  });

  it('offers a retry that renders the screen again', () => {
    const { getByText, rerender } = render(
      <ErrorBoundary><Bomb explode /></ErrorBoundary>,
    );
    rerender(<ErrorBoundary><Bomb explode={false} /></ErrorBoundary>);
    fireEvent.click(getByText('נסה שוב'));
    expect(getByText('ok')).toBeTruthy();
  });

  it('can open the log file from the crash screen', () => {
    const { getByText } = render(<ErrorBoundary><Bomb explode /></ErrorBoundary>);
    fireEvent.click(getByText('פתח יומן שגיאות'));
    expect(openLogFile).toHaveBeenCalled();
  });
});

describe('the shell keeps the app alive', () => {
  const main = readFileSync(process.cwd() + '/electron/main.cjs', 'utf8');

  it('writes uncaught errors and dead renderers to crash.log', () => {
    expect(main).toContain("process.on('uncaughtException'");
    expect(main).toContain("process.on('unhandledRejection'");
    expect(main).toContain("'render-process-gone'");
    expect(main).toContain('crash.log');
    expect(main).toContain("ipcMain.on('app:logError'");
    expect(main).toContain("ipcMain.handle('app:openLog'");
  });

  it('reloads a dead renderer, but not in a loop', () => {
    expect(main).toContain('recoveries >= 2');
    expect(main).toContain('mainWindow.reload()');
  });

  it('the app is wrapped in the boundary and reports stray errors', () => {
    const entry = readFileSync(process.cwd() + '/src/main.jsx', 'utf8');
    expect(entry).toContain('<ErrorBoundary>');
    expect(entry).toContain("window.addEventListener('error'");
    expect(entry).toContain("window.addEventListener('unhandledrejection'");
  });

  it('settings can open the log', () => {
    const view = readFileSync(process.cwd() + '/src/views/SettingsView.jsx', 'utf8');
    expect(view).toContain('יומן שגיאות');
    expect(view).toContain('openLogFile()');
  });

  it('the preload exposes the two logging calls', () => {
    const preload = readFileSync(process.cwd() + '/electron/preload.cjs', 'utf8');
    expect(preload).toContain("logError: (payload) => ipcRenderer.send('app:logError', payload)");
    expect(preload).toContain("openLog: () => ipcRenderer.invoke('app:openLog')");
  });
});
