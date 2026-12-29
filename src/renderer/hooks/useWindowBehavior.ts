import { useEffect, useRef } from 'react';

import { shouldPersistWindowSize } from '../../shared/windowBehavior';
import { useAppState, useDispatch } from '../state/store';

/**
 * Hook for window behavior
 * - Handles activeTabOnShow setting when window becomes visible
 * - Handles window resize to persist window size
 *
 * Implementation note:
 * We listen to IPC WINDOW_SHOWN event from main process instead of DOM events because:
 * - visibilitychange: Not triggered by Electron's BrowserWindow.show()/hide()
 * - focus: Triggers on any focus gain (e.g., clicking window, switching from other apps),
 *   not just when window is explicitly shown via hotkey or tray
 */
export function useWindowBehavior() {
  const state = useAppState();
  const dispatch = useDispatch();

  // Use ref to access latest settings in event callbacks without re-registering listeners
  const settingsRef = useRef(state.settings);
  settingsRef.current = state.settings;

  // Handle activeTabOnShow when window is shown
  useEffect(() => {
    let frame = 0;
    let revealTimer: ReturnType<typeof setTimeout> | undefined;

    const unsubscribe = window.electronAPI.onWindowShown((traceId) => {
      const settings = settingsRef.current;
      if (settings) {
        const activeTabOnShow = settings.activeTabOnShow;
        if (activeTabOnShow !== 'lastUsed') {
          dispatch({ type: 'SET_ACTIVE_TAB', tabId: activeTabOnShow });
        }
      }
      if (traceId) {
        window.electronAPI.reportWindowShowTrace(traceId, 'rendererHandled');
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => {
          frame = requestAnimationFrame(() => {
            window.electronAPI.reportWindowShowTrace(traceId, 'doubleRaf');
          });
        });
      }

      const container = document.querySelector<HTMLElement>('.app-container');
      if (container) {
        if (revealTimer !== undefined) {
          clearTimeout(revealTimer);
          revealTimer = undefined;
        }
        if (container.getAttribute('data-window-reveal') === 'entering') {
          container.removeAttribute('data-window-reveal');
          void container.offsetWidth;
        }
        container.setAttribute('data-window-reveal', 'entering');
        revealTimer = setTimeout(() => {
          revealTimer = undefined;
          container.removeAttribute('data-window-reveal');
        }, 220);
      }
    });
    return () => {
      unsubscribe();
      cancelAnimationFrame(frame);
      if (revealTimer !== undefined) {
        clearTimeout(revealTimer);
      }
    };
  }, [dispatch]);

  // Handle window ratio changes (will be saved by useConfigSync)
  useEffect(() => {
    return window.electronAPI.onWindowSizeRatioChanged((width, height) => {
      const settings = settingsRef.current;
      if (settings) {
        if (
          !shouldPersistWindowSize({
            lockWindowCenter: settings.lockWindowCenter,
            isDragDropMode: state.ui.isDragDropMode,
          })
        ) {
          return;
        }
        const currentRatio = settings.windowSizeRatio;
        if (!currentRatio || currentRatio.width !== width || currentRatio.height !== height) {
          dispatch({
            type: 'UPDATE_SETTINGS',
            settings: { windowSizeRatio: { width, height } },
          });
        }
      }
    });
  }, [dispatch, state.ui.isDragDropMode]);
}
