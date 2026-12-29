import './styles/global.css';

import { useCallback, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { VirtualKeyboard } from './components/keyboard/VirtualKeyboard';
import { TopBar } from './components/layout/TopBar';
import { AboutModal } from './components/modals/AboutModal';
import { EditKeyModal } from './components/modals/EditKeyModal';
import { EditTabModal } from './components/modals/EditTabModal';
import { HotkeySettingsModal } from './components/modals/HotkeySettingsModal';
import { OptionsModal } from './components/modals/OptionsModal';
import { useCloseOnWindowHide } from './hooks/useCloseOnWindowHide';
import { useCompactWindowHeight } from './hooks/useCompactWindowHeight';
import { useConfigSync } from './hooks/useConfigSync';
import { useCustomStyle } from './hooks/useCustomStyle';
import { useErrorDialog } from './hooks/useErrorDialog';
import { useFontFamily } from './hooks/useFontFamily';
import { useKeyboardNav } from './hooks/useKeyboardNav';
import { useTheme } from './hooks/useTheme';
import { useWindowBehavior } from './hooks/useWindowBehavior';
import { useWindowTitle } from './hooks/useWindowTitle';
import i18n from './i18n';
import { AppStateProvider, useAppState, useDispatch } from './state/store';

function AppContent() {
  const { t } = useTranslation();
  const state = useAppState();
  const dispatch = useDispatch();
  const closeModal = useCallback(() => {
    dispatch({ type: 'CLOSE_MODAL' });
  }, [dispatch]);

  const flushCurrentConfig = useConfigSync();

  useCloseOnWindowHide(closeModal);

  useErrorDialog();

  useKeyboardNav();

  useTheme();

  useFontFamily();

  useCustomStyle();

  useCompactWindowHeight();

  useWindowBehavior();

  useWindowTitle();

  // StrictMode can replay the effect while the initial IPC is still in flight.
  // Keep this request local to the mount so an explicit profile reload is always fresh.
  const initialLoad = useRef<ReturnType<typeof window.electronAPI.loadConfig> | null>(null);
  useEffect(() => {
    let active = true;
    async function load() {
      try {
        initialLoad.current ??= window.electronAPI.loadConfig();
        const { settings, profile } = await initialLoad.current;
        if (active) dispatch({ type: 'SET_CONFIG', settings, profile });
      } catch {
        if (active) {
          dispatch({ type: 'SET_ERROR', error: i18n.t('errors.failedToLoadConfiguration') });
        }
      } finally {
        initialLoad.current = null;
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [dispatch]);

  if (state.ui.isLoading) {
    return (
      <div className="app-container">
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            height: '100%',
            fontSize: '1.2em',
            color: 'var(--text-color)',
          }}
        >
          {t('app.loading')}
        </div>
      </div>
    );
  }

  // After loading, settings is guaranteed to be non-null
  const settings = state.settings!;

  // Determine if menu should be hidden
  const isMenuHidden = settings.hideElements.menu;

  // Container class based on menu visibility (reveal-key state is managed by useKeyboardNav)
  const containerClass =
    isMenuHidden && !state.ui.isMenuRevealKeyPressed
      ? 'app-container menu-hidden'
      : 'app-container';

  const renderModal = () => {
    switch (state.ui.modal.type) {
      case 'editKey':
        return <EditKeyModal keyConfig={state.ui.modal.key} />;
      case 'editTab':
        return <EditTabModal tabId={state.ui.modal.tabId} />;
      case 'hotkeySettings':
        return <HotkeySettingsModal />;
      case 'options':
        return <OptionsModal />;
      case 'about':
        return <AboutModal />;
      default:
        return null;
    }
  };

  return (
    <div className={containerClass}>
      <TopBar flushCurrentConfig={flushCurrentConfig} />
      <VirtualKeyboard />

      {renderModal()}
    </div>
  );
}

export function App() {
  return (
    <AppStateProvider>
      <AppContent />
    </AppStateProvider>
  );
}
