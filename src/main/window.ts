import type { Display, Event as ElectronEvent } from 'electron';
import { app, BrowserWindow, nativeTheme, screen } from 'electron';

import { APP_NAME } from '../shared/constants';
import { IPC_CHANNELS } from '../shared/ipcChannels';
import type { AppSettings, WindowSize } from '../shared/types';
import {
  getCenteredWindowPosition,
  getContentZoomFactor,
  getLayoutForDisplay,
  getWindowSizeRatio,
  normalizeWindowSizeToWorkArea,
  resolveWindowLayout,
  shouldAllowWindowMovement,
  shouldAllowWindowResize,
  type WindowLayout,
} from '../shared/windowBehavior';
import { loadSettings, saveSettings } from './configStore';
import log from './logger';
import { IS_LINUX, IS_WINDOWS } from './platform';
import {
  attachShowDiagnostics,
  beginShowTrace,
  discardShowTrace,
  markShowTrace,
  measureShowCall,
} from './showDiagnostics';
import { getWindowBoundsUpdate } from './windowPlacement';

declare const MAIN_WINDOW_WEBPACK_ENTRY: string;
declare const MAIN_WINDOW_PRELOAD_WEBPACK_ENTRY: string;

let mainWindow: BrowserWindow | null = null;
let isLockWindowCenter = false;
let isDragDropMode = false;
let nativeDialogDepth = 0;
let rendererModalAutoHideDepth = 0;
let preferredLayout: WindowLayout | null = null;
let lastProgrammaticResizeSize: WindowSize | null = null;
let programmaticResizeGuardTimer: ReturnType<typeof setTimeout> | null = null;
let pendingResizeOnlyPlatformPersistence: BrowserWindow | null = null;
let isManualWindowResize = false;
let resizePersistenceTimer: ReturnType<typeof setTimeout> | null = null;
let displayTopologyRestoreTimer: ReturnType<typeof setTimeout> | null = null;

const DISPLAY_LAYOUT_METRICS = new Set(['bounds', 'workArea', 'scaleFactor']);
const PROGRAMMATIC_RESIZE_GUARD_MS = 1000;
const DISPLAY_TOPOLOGY_SETTLE_MS = 500;

function getWindowBackgroundColor(theme?: AppSettings['theme']): string {
  const isDark =
    theme === 'dark' || (theme !== 'light' && Boolean(nativeTheme?.shouldUseDarkColors));
  return isDark ? '#12141a' : '#f6f7f9';
}

function getCursorDisplay(traceId?: string, phase = 'display'): Display {
  const point = measureShowCall(traceId, `${phase}.screen.getCursorScreenPoint`, () =>
    screen.getCursorScreenPoint(),
  );
  return measureShowCall(traceId, `${phase}.screen.getDisplayNearestPoint`, () =>
    screen.getDisplayNearestPoint(point),
  );
}

function suppressProgrammaticResizeNotifications(size?: WindowSize): void {
  if (size) {
    if (programmaticResizeGuardTimer) {
      clearTimeout(programmaticResizeGuardTimer);
    }
    pendingResizeOnlyPlatformPersistence = null;
    lastProgrammaticResizeSize = size;
    programmaticResizeGuardTimer = setTimeout(() => {
      programmaticResizeGuardTimer = null;
      lastProgrammaticResizeSize = null;
      const pendingWin = pendingResizeOnlyPlatformPersistence;
      pendingResizeOnlyPlatformPersistence = null;
      if (pendingWin && getMainWindow() === pendingWin) {
        scheduleWindowSizePersistence(pendingWin);
      }
    }, PROGRAMMATIC_RESIZE_GUARD_MS);
  }
}

function clearProgrammaticResizeGuard(): void {
  if (programmaticResizeGuardTimer) {
    clearTimeout(programmaticResizeGuardTimer);
    programmaticResizeGuardTimer = null;
  }
  lastProgrammaticResizeSize = null;
  pendingResizeOnlyPlatformPersistence = null;
}

function clearPendingWindowSizePersistence(): void {
  if (resizePersistenceTimer) {
    clearTimeout(resizePersistenceTimer);
    resizePersistenceTimer = null;
  }
}

function clearPendingDisplayTopologyRestore(): void {
  if (displayTopologyRestoreTimer) {
    clearTimeout(displayTopologyRestoreTimer);
    displayTopologyRestoreTimer = null;
  }
}

function restoreLayoutAfterDisplayChange(win: BrowserWindow, traceId?: string): void {
  try {
    const bounds = measureShowCall(traceId, 'displayChange.window.getBounds', () =>
      win.getBounds(),
    );
    const display = measureShowCall(traceId, 'displayChange.screen.getDisplayMatching', () =>
      screen.getDisplayMatching(bounds),
    );
    applyPreferredLayoutToDisplay(win, display, bounds, traceId);
  } catch (error) {
    log.error('Failed to adapt window after display change', { scope: 'window', error });
  }
}

function scheduleDisplayTopologyRestore(): void {
  const win = getMainWindow();
  if (!win) {
    return;
  }

  clearPendingWindowSizePersistence();
  clearPendingDisplayTopologyRestore();
  displayTopologyRestoreTimer = setTimeout(() => {
    displayTopologyRestoreTimer = null;
    const currentWindow = getMainWindow();
    if (currentWindow) {
      restoreLayoutAfterDisplayChange(currentWindow);
    }
  }, DISPLAY_TOPOLOGY_SETTLE_MS);
}

function persistCurrentWindowSize(
  win: BrowserWindow,
  programmaticResizeSizeAtEvent: WindowSize | null = null,
): void {
  if (!preferredLayout || win.isMaximized() || win.isFullScreen()) {
    return;
  }

  const [width, height] = win.getSize();
  const currentSize = { width, height };
  const guardedSize = lastProgrammaticResizeSize ?? programmaticResizeSizeAtEvent;
  if (guardedSize) {
    // Per-monitor DPI transitions can report stale intermediate bounds before the
    // explicit target is reached. Keep the entire transition generation suppressed,
    // even if its debounce callback runs just after the time-based guard expires.
    if (IS_LINUX && !isSameWindowSize(currentSize, guardedSize)) {
      if (lastProgrammaticResizeSize) {
        pendingResizeOnlyPlatformPersistence = win;
      } else {
        scheduleWindowSizePersistence(win);
      }
    }
    return;
  }

  const currentBounds = win.getBounds();
  const currentDisplay = screen.getDisplayMatching(currentBounds);
  const normalizedSize = normalizeWindowSizeToWorkArea(currentSize, currentDisplay.workArea);
  const sizeRatio = getWindowSizeRatio(normalizedSize, currentDisplay.bounds);
  const wasConstrained = !isSameWindowSize(currentSize, normalizedSize);

  preferredLayout.windowSizeRatio = sizeRatio;
  applyZoomFactorIfChanged(
    win,
    getContentZoomFactor(preferredLayout.contentScaleRatio, currentDisplay.bounds, normalizedSize),
  );
  win.webContents.send(IPC_CHANNELS.WINDOW_SIZE_RATIO_CHANGED, sizeRatio.width, sizeRatio.height);

  if (wasConstrained) {
    applyWindowSize(win, currentDisplay, currentBounds, normalizedSize);
  }
}

function scheduleWindowSizePersistence(win: BrowserWindow): void {
  clearPendingWindowSizePersistence();
  const programmaticResizeSizeAtEvent = lastProgrammaticResizeSize
    ? { ...lastProgrammaticResizeSize }
    : null;
  resizePersistenceTimer = setTimeout(() => {
    resizePersistenceTimer = null;
    if (getMainWindow() === win) {
      persistCurrentWindowSize(win, programmaticResizeSizeAtEvent);
    }
  }, 150);
}

export function createMainWindow(startupSettings?: AppSettings): BrowserWindow {
  if (mainWindow && !mainWindow.isDestroyed()) {
    return mainWindow;
  }

  const settings = startupSettings ?? loadSettings();
  isLockWindowCenter = settings.lockWindowCenter;
  isDragDropMode = false;

  const currentDisplay = getCursorDisplay();
  const { layout, needsMigration } = resolveWindowLayout(settings, currentDisplay);
  preferredLayout = layout;
  if (needsMigration) {
    log.info('Migrating window and content layout to display ratios', {
      scope: 'window',
      displayId: currentDisplay.id,
      displayBounds: currentDisplay.bounds,
      ...layout,
    });
    saveSettings({ ...settings, ...layout });
  }
  const { size, zoomFactor } = getLayoutForDisplay(layout, currentDisplay);

  mainWindow = new BrowserWindow({
    ...size,
    ...(isLockWindowCenter
      ? getCenteredWindowPosition(size, currentDisplay.workArea)
      : { center: true }),
    resizable: true,
    maximizable: false,
    fullscreenable: false,
    frame: false,
    alwaysOnTop: true,
    show: false,
    paintWhenInitiallyHidden: true,
    backgroundColor: getWindowBackgroundColor(settings.theme),
    title: APP_NAME,
    webPreferences: {
      preload: MAIN_WINDOW_PRELOAD_WEBPACK_ENTRY,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false, // Disable background throttling for faster hotkey response
      zoomFactor,
    },
  });
  screen.on('display-metrics-changed', handleDisplayMetricsChanged);
  screen.on('display-added', scheduleDisplayTopologyRestore);
  screen.on('display-removed', scheduleDisplayTopologyRestore);

  void mainWindow.loadURL(MAIN_WINDOW_WEBPACK_ENTRY);
  attachShowDiagnostics(mainWindow);

  mainWindow.on('blur', () => {
    if (nativeDialogDepth > 0 || rendererModalAutoHideDepth > 0) {
      return;
    }
    if (!isDragDropMode && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.hide();
    }
  });

  mainWindow.on('close', (event) => {
    event.preventDefault();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.hide();
    }
  });

  mainWindow.on('closed', () => {
    clearPendingWindowSizePersistence();
    clearPendingDisplayTopologyRestore();
    screen.off('display-metrics-changed', handleDisplayMetricsChanged);
    screen.off('display-added', scheduleDisplayTopologyRestore);
    screen.off('display-removed', scheduleDisplayTopologyRestore);
    mainWindow = null;
    preferredLayout = null;
    clearProgrammaticResizeGuard();
    isManualWindowResize = false;
  });

  mainWindow.on('minimize', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      notifyWindowHidden(mainWindow);
    }
  });

  mainWindow.on('hide', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      notifyWindowHidden(mainWindow);
    }
  });

  // Only Linux needs resize-only persistence as a fallback. Windows and macOS emit
  // will-resize/resized for user drags, while display topology changes can emit resize
  // without user intent and must never overwrite the saved display ratio.
  mainWindow.on('resize', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (isManualWindowResize) {
        clearPendingWindowSizePersistence();
      } else if (IS_LINUX && !displayTopologyRestoreTimer) {
        scheduleWindowSizePersistence(mainWindow);
      } else {
        clearPendingWindowSizePersistence();
      }
    }
  });

  mainWindow.on('will-move', (event) => {
    if (!shouldAllowWindowMovement({ lockWindowCenter: isLockWindowCenter, isDragDropMode })) {
      event.preventDefault();
    }
  });

  mainWindow.on('moved', handleMainWindowMoved);

  mainWindow.on('will-resize', (event) => {
    if (!shouldAllowWindowResize({ lockWindowCenter: isLockWindowCenter, isDragDropMode })) {
      event.preventDefault();
      return;
    }
    clearProgrammaticResizeGuard();
    isManualWindowResize = true;
  });

  mainWindow.on('resized', () => {
    const completedManualResize = isManualWindowResize;
    isManualWindowResize = false;
    if (completedManualResize && mainWindow && !mainWindow.isDestroyed()) {
      persistCurrentWindowSize(mainWindow);
    }
  });

  applyWindowInteractionPolicy(mainWindow);

  // A tray launch can compact hidden rows before the first show. Normalize
  // fractional-DPI constructor rounding before those dimensions are persisted.
  if (settings.startInTray && IS_WINDOWS && !Number.isInteger(currentDisplay.scaleFactor)) {
    applyWindowSize(mainWindow, currentDisplay, mainWindow.getBounds(), size);
  }

  return mainWindow;
}

export function getMainWindow(traceId?: string): BrowserWindow | null {
  if (
    mainWindow &&
    !measureShowCall(traceId, 'window.isDestroyed', () => mainWindow!.isDestroyed())
  ) {
    return mainWindow;
  }
  return null;
}

function placeWindowOnCursorDisplay(win: BrowserWindow, traceId?: string): void {
  clearPendingDisplayTopologyRestore();
  try {
    const display = getCursorDisplay(traceId, 'position');
    const bounds = measureShowCall(traceId, 'position.window.getBounds', () => win.getBounds());
    applyPreferredLayoutToDisplay(win, display, bounds, traceId);
  } catch (error) {
    log.error('Failed to center window', { scope: 'window', error });
  }
}

function applyZoomFactorIfChanged(
  win: BrowserWindow,
  zoomFactor: number,
  traceId?: string,
  phase = 'zoom',
): void {
  const currentZoom = measureShowCall(traceId, `${phase}.webContents.getZoomFactor`, () =>
    win.webContents.getZoomFactor(),
  );
  if (Math.abs(currentZoom - zoomFactor) < 0.000001) {
    return;
  }
  measureShowCall(traceId, `${phase}.webContents.setZoomFactor`, () =>
    win.webContents.setZoomFactor(zoomFactor),
  );
}

function applyWindowSize(
  win: BrowserWindow,
  display: Display,
  currentBounds: Electron.Rectangle,
  size: WindowSize,
  traceId?: string,
): void {
  const bounds = getWindowBoundsUpdate(currentBounds, display, size, isLockWindowCenter, traceId);
  if (!bounds) return;
  suppressProgrammaticResizeNotifications(size);
  measureShowCall(traceId, 'position.window.setBounds', () => win.setBounds(bounds));
}

function applyPreferredLayoutToDisplay(
  win: BrowserWindow,
  display: Display,
  currentBounds: Electron.Rectangle,
  traceId?: string,
): void {
  if (!preferredLayout) {
    return;
  }

  clearPendingWindowSizePersistence();
  const { size: displaySize, zoomFactor } = getLayoutForDisplay(preferredLayout, display);
  applyZoomFactorIfChanged(win, zoomFactor, traceId, 'position');
  applyWindowSize(win, display, currentBounds, displaySize, traceId);
}

function handleMainWindowMoved(): void {
  if (isLockWindowCenter) return;
  const win = getMainWindow();
  if (win) restoreLayoutAfterDisplayChange(win);
}

function handleDisplayMetricsChanged(
  _event: ElectronEvent,
  display: Display,
  changedMetrics: string[],
): void {
  const win = getMainWindow();
  if (!win || !changedMetrics.some((metric) => DISPLAY_LAYOUT_METRICS.has(metric))) {
    return;
  }

  const windowDisplay = screen.getDisplayMatching(win.getBounds());
  if (windowDisplay.id !== display.id) {
    return;
  }

  // Resolution, DPI and work-area events can describe the same display transition.
  scheduleDisplayTopologyRestore();
}

function restoreNormalWindowState(win: BrowserWindow, traceId?: string): void {
  try {
    const wasFullScreen = measureShowCall(traceId, 'restore.window.isFullScreen', () =>
      win.isFullScreen(),
    );
    const wasMaximized = measureShowCall(traceId, 'restore.window.isMaximized', () =>
      win.isMaximized(),
    );
    if (wasFullScreen) {
      measureShowCall(traceId, 'restore.window.setFullScreen', () => win.setFullScreen(false));
    }
    if (wasMaximized) {
      measureShowCall(traceId, 'restore.window.unmaximize', () => win.unmaximize());
    }
  } catch (error) {
    log.error('Failed to restore window state', { scope: 'window', error });
  }
}

function isSameWindowSize(a: WindowSize, b: WindowSize): boolean {
  return (
    Math.round(a.width) === Math.round(b.width) && Math.round(a.height) === Math.round(b.height)
  );
}

function applyWindowInteractionPolicy(win: BrowserWindow): void {
  const state = { lockWindowCenter: isLockWindowCenter, isDragDropMode };
  win.setMovable(shouldAllowWindowMovement(state));
  win.setResizable(shouldAllowWindowResize(state));
  win.setAlwaysOnTop(nativeDialogDepth === 0 && isLockWindowCenter);
  win.setVisibleOnAllWorkspaces(isLockWindowCenter, { visibleOnFullScreen: isLockWindowCenter });
}

function notifyWindowHidden(win: BrowserWindow): void {
  if (!win.webContents.isDestroyed()) {
    win.webContents.send(IPC_CHANNELS.WINDOW_HIDDEN);
  }
}

export function toggleMainWindow(): void {
  const traceId = beginShowTrace('hotkey');
  const win = getMainWindow(traceId);
  if (win && measureShowCall(traceId, 'hotkey.window.isVisible', () => win.isVisible())) {
    discardShowTrace(traceId);
    win.hide();
    return;
  }
  presentMainWindow(win, traceId);
}

export function showMainWindow(): void {
  const traceId = beginShowTrace('app');
  presentMainWindow(getMainWindow(traceId), traceId);
}

function presentMainWindow(current: BrowserWindow | null, traceId?: string): void {
  const win = current ?? measureShowCall(traceId, 'window.createMainWindow', createMainWindow);
  markShowTrace(traceId, 'windowReady');

  if (isLockWindowCenter) {
    restoreNormalWindowState(win, traceId);
    // Apply the final size and position together; resizing first causes another native layout.
    placeWindowOnCursorDisplay(win, traceId);
    markShowTrace(traceId, 'sizeRestored');
    markShowTrace(traceId, 'positioned');
  } else if (displayTopologyRestoreTimer) {
    clearPendingDisplayTopologyRestore();
    restoreLayoutAfterDisplayChange(win, traceId);
  }

  // In drag-drop mode, use app.focus to force switch to the window's desktop (macOS only)
  if (isDragDropMode) {
    measureShowCall(traceId, 'app.focus', () => app.focus({ steal: true }));
  }

  measureShowCall(traceId, 'window.show', () => win.show());
  markShowTrace(traceId, 'showReturned');
  // On Windows, win.show() already activates and focuses the window; avoid a duplicate SetForegroundWindow.
  if (typeof win.isFocused !== 'function' || !win.isFocused()) {
    measureShowCall(traceId, 'window.focus', () => win.focus());
  }
  markShowTrace(traceId, 'focusReturned');

  // Notify renderer that window is shown (for activeTabOnShow feature)
  measureShowCall(traceId, 'webContents.send', () =>
    win.webContents.send(IPC_CHANNELS.WINDOW_SHOWN, traceId),
  );
  markShowTrace(traceId, 'ipcSent');
}

export function hideMainWindow(): void {
  const win = getMainWindow();
  if (win) {
    win.hide();
  }
}

export function minimizeMainWindow(): void {
  const win = getMainWindow();
  if (win) {
    win.minimize();
  }
}

export function setWindowThemeBackground(theme: AppSettings['theme']): void {
  const win = getMainWindow();
  if (win && typeof win.setBackgroundColor === 'function') {
    win.setBackgroundColor(getWindowBackgroundColor(theme));
  }
}

export function resizeMainWindowByHeightDelta(delta: number): void {
  const win = getMainWindow();
  if (!win || !preferredLayout || !Number.isFinite(delta) || Math.abs(delta) < 1) {
    return;
  }

  clearPendingWindowSizePersistence();

  restoreNormalWindowState(win);
  let [width, height] = win.getSize();
  const currentBounds = win.getBounds();
  const currentDisplay = screen.getDisplayMatching(currentBounds);
  const currentWorkArea = currentDisplay.workArea;
  if (IS_WINDOWS && !Number.isInteger(currentDisplay.scaleFactor)) {
    // Use the saved size only when it reproduces the current native bounds.
    // Otherwise an intervening manual resize takes precedence.
    const preferred = getLayoutForDisplay(preferredLayout, currentDisplay).size;
    const live = { ...currentBounds, width, height };
    if (!getWindowBoundsUpdate(live, currentDisplay, preferred, isLockWindowCenter)) {
      ({ width, height } = preferred);
    }
  }
  const zoomFactor = getContentZoomFactor(
    preferredLayout.contentScaleRatio,
    currentDisplay.bounds,
    { width },
  );
  const nextSize = normalizeWindowSizeToWorkArea(
    { width, height: height + Math.round(delta * zoomFactor) },
    currentWorkArea,
  );

  if (isSameWindowSize({ width, height }, nextSize)) {
    return;
  }

  try {
    const sizeRatio = getWindowSizeRatio(nextSize, currentDisplay.bounds);
    preferredLayout.windowSizeRatio = sizeRatio;
    applyWindowSize(win, currentDisplay, currentBounds, nextSize);
    win.webContents.send(IPC_CHANNELS.WINDOW_SIZE_RATIO_CHANGED, sizeRatio.width, sizeRatio.height);
  } catch (error) {
    log.error('Failed to resize window for hidden rows', {
      scope: 'window',
      delta,
      size: nextSize,
      error,
    });
  }
}

export function setWindowAutoHideSuspended(suspended: boolean): void {
  rendererModalAutoHideDepth = Math.max(0, rendererModalAutoHideDepth + (suspended ? 1 : -1));
}

export async function keepMainWindowVisibleDuringNativeDialog<T>(
  task: () => Promise<T>,
): Promise<T> {
  nativeDialogDepth += 1;
  try {
    const win = getMainWindow();
    if (win && !win.isDestroyed()) {
      if (nativeDialogDepth === 1) {
        win.setAlwaysOnTop(false);
      }
      win.show();
    }

    return await task();
  } finally {
    nativeDialogDepth = Math.max(0, nativeDialogDepth - 1);
    const currentWin = getMainWindow();
    if (nativeDialogDepth === 0 && currentWin && !currentWin.isDestroyed()) {
      applyWindowInteractionPolicy(currentWin);
    }
  }
}

export function setLockWindowCenter(enabled: boolean): void {
  isLockWindowCenter = enabled;
  if (enabled) {
    isDragDropMode = false;
  }
  const win = getMainWindow();
  if (win) {
    if (enabled) {
      restoreNormalWindowState(win);
      placeWindowOnCursorDisplay(win);
    }
    applyWindowInteractionPolicy(win);
  }
}

export function setDragDropMode(enabled: boolean): void {
  isDragDropMode = enabled;
  if (enabled) {
    isLockWindowCenter = false;
  }
  const win = getMainWindow();
  if (win) {
    if (isLockWindowCenter) {
      placeWindowOnCursorDisplay(win);
    }
    applyWindowInteractionPolicy(win);
  }
}
