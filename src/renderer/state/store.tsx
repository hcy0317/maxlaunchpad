import React, { createContext, ReactNode, useContext, useReducer } from 'react';

import type { AppSettings, KeyboardProfile, KeyConfig } from '../../shared/types';

// ============ State Types ============

// Discriminated union for modal state - ensures type safety and prevents invalid states
type ModalState =
  | { type: 'none' }
  | { type: 'editKey'; key: KeyConfig }
  | { type: 'editTab'; tabId: string }
  | { type: 'hotkeySettings' }
  | { type: 'options' }
  | { type: 'about' };

export interface KeyMoveLocation {
  tabId: string;
  keyId: string;
}

export interface ConfigSnapshot {
  settings: AppSettings;
  profile: KeyboardProfile;
}

export interface AppState {
  // Persisted config (loaded from files)
  settings: AppSettings | null;
  profile: KeyboardProfile | null;

  // Ephemeral UI state (not persisted)
  ui: {
    activeTabId: string;
    searchQuery: string;
    isDragDropMode: boolean; // Runtime only, resets on restart
    isMenuRevealKeyPressed: boolean; // Configured menu reveal key is pressed
    isConfigDirty: boolean;
    configSaveFailed: boolean;
    configRevision: number;
    // The last unsaved edit to each file; a new revision never reuses an older number.
    pendingConfig: { settings?: number; profile?: number };
    isLoading: boolean;
    error: string | null;
    modal: ModalState; // Discriminated union for modal state
    clipboardKey: KeyConfig | null; // Internal clipboard for Copy/Cut/Paste (not system clipboard)
  };
}

// ============ Actions ============

export type Action =
  // Config actions
  | ({ type: 'SET_CONFIG' } & ConfigSnapshot)
  | ({ type: 'PROFILE_OPENED'; source: ConfigSnapshot; conflictError: string } & ConfigSnapshot)
  | ({ type: 'PROFILE_SAVED_AS'; filePath: string } & ConfigSnapshot)
  | { type: 'UPDATE_SETTINGS'; settings: Partial<AppSettings> }
  | { type: 'UPDATE_KEY'; key: KeyConfig }
  | { type: 'MOVE_KEY'; source: KeyMoveLocation; target: KeyMoveLocation }
  | { type: 'DELETE_KEY'; tabId: string; keyId: string }
  | { type: 'MOVE_TAB'; sourceTabId: string; targetTabId: string }
  | { type: 'UPDATE_TAB'; tabId: string; label: string }
  // UI actions
  | { type: 'SET_ACTIVE_TAB'; tabId: string }
  | { type: 'SET_SEARCH_QUERY'; query: string }
  | { type: 'SET_DRAG_DROP_MODE'; enabled: boolean }
  | { type: 'SET_MENU_REVEAL_KEY_PRESSED'; pressed: boolean }
  | { type: 'SET_CONFIG_DIRTY'; dirty: true; file?: 'settings' | 'profile' }
  | { type: 'SET_CONFIG_DIRTY'; dirty: false; revision?: number }
  | { type: 'CONFIG_SAVE_FAILED'; revision: number }
  | { type: 'SET_ERROR'; error: string | null }
  | { type: 'OPEN_EDIT_KEY_MODAL'; key: KeyConfig }
  | { type: 'OPEN_EDIT_TAB_MODAL'; tabId: string }
  | { type: 'OPEN_HOTKEY_SETTINGS_MODAL' }
  | { type: 'OPEN_OPTIONS_MODAL' }
  | { type: 'OPEN_ABOUT_MODAL' }
  | { type: 'CLOSE_MODAL' }
  // Internal clipboard actions (Copy/Cut/Paste - does NOT use system clipboard)
  | { type: 'SET_CLIPBOARD'; key: KeyConfig | null };

// ============ Initial State ============

export const initialState: AppState = {
  settings: null,
  profile: null,
  ui: {
    activeTabId: '1',
    searchQuery: '',
    isDragDropMode: false,
    isMenuRevealKeyPressed: false,
    isConfigDirty: false,
    configSaveFailed: false,
    configRevision: 0,
    pendingConfig: {},
    isLoading: true,
    error: null,
    modal: { type: 'none' },
    clipboardKey: null,
  },
};

// ============ Reducer ============

function markConfigDirty(
  ui: AppState['ui'],
  file: 'settings' | 'profile' | 'both',
): AppState['ui'] {
  const revision = ui.configRevision + 1;
  return {
    ...ui,
    isConfigDirty: true,
    configSaveFailed: false,
    configRevision: revision,
    pendingConfig:
      file === 'both'
        ? { settings: revision, profile: revision }
        : { ...ui.pendingConfig, [file]: revision },
  };
}

function clearPendingConfig(ui: AppState['ui']): AppState['ui'] {
  return { ...ui, isConfigDirty: false, configSaveFailed: false, pendingConfig: {} };
}

function matchesFields<T extends object>(value: T, fields: Partial<T>): boolean {
  return (Object.keys(fields) as Array<keyof T>).every((key) => value[key] === fields[key]);
}

function retryFailedSave(state: AppState, file: 'settings' | 'profile'): AppState {
  if (!state.ui.configSaveFailed || !state.ui.pendingConfig[file]) return state;
  // Rearm the debounce for the same revision. Already confirmed files stay confirmed.
  return { ...state, ui: { ...state.ui, configSaveFailed: false } };
}

export function reducer(state: AppState, action: Action): AppState {
  switch (action.type) {
    case 'SET_CONFIG':
    case 'PROFILE_OPENED': {
      // An IPC event can queue an update before React commits the snapshot read
      // by the menu. Never redirect an unsaved source edit to the selected file.
      let settings = action.settings;
      let ui = clearPendingConfig(state.ui);
      if (action.type === 'PROFILE_OPENED') {
        if (state.profile !== action.source.profile) {
          return {
            ...state,
            ui: { ...markConfigDirty(state.ui, 'settings'), error: action.conflictError },
          };
        }
        if (state.settings && state.settings !== action.source.settings) {
          settings = { ...state.settings, activeProfilePath: action.settings.activeProfilePath };
          ui = markConfigDirty(ui, 'settings');
        }
      }
      return {
        ...state,
        settings,
        profile: action.profile,
        ui: {
          ...ui,
          isDragDropMode: settings.lockWindowCenter ? false : state.ui.isDragDropMode,
          isLoading: false,
        },
      };
    }

    case 'PROFILE_SAVED_AS': {
      if (
        !state.settings ||
        state.settings.activeProfilePath !== action.settings.activeProfilePath
      ) {
        return state;
      }
      // Save As copied a snapshot. Keep any edits made during the destination IPC
      // and give them a new revision so a late acknowledgement cannot clear them.
      const changedSettings = state.settings !== action.settings;
      const changedProfile = state.profile !== action.profile;
      let ui = clearPendingConfig(state.ui);
      if (changedSettings || changedProfile) {
        const file = changedSettings ? (changedProfile ? 'both' : 'settings') : 'profile';
        ui = markConfigDirty(ui, file);
      }
      return {
        ...state,
        settings: { ...state.settings, activeProfilePath: action.filePath },
        ui,
      };
    }

    case 'UPDATE_SETTINGS': {
      if (!state.settings) return state;
      if (matchesFields(state.settings, action.settings)) return retryFailedSave(state, 'settings');
      const nextSettings = { ...state.settings, ...action.settings };
      const lockCenterEnabled = action.settings.lockWindowCenter === true;
      const pathChanged = nextSettings.activeProfilePath !== state.settings.activeProfilePath;
      return {
        ...state,
        settings: nextSettings,
        ui: {
          ...markConfigDirty(state.ui, pathChanged ? 'both' : 'settings'),
          isDragDropMode: lockCenterEnabled ? false : state.ui.isDragDropMode,
        },
      };
    }

    case 'UPDATE_KEY': {
      if (!state.profile) return state;
      const keys = state.profile.keys;
      const idx = keys.findIndex(
        (keyConfig) => keyConfig.tabId === action.key.tabId && keyConfig.id === action.key.id,
      );
      if (
        idx >= 0 &&
        matchesFields(keys[idx], action.key) &&
        matchesFields(action.key, keys[idx])
      ) {
        return retryFailedSave(state, 'profile');
      }
      const newKeys =
        idx >= 0
          ? [...keys.slice(0, idx), action.key, ...keys.slice(idx + 1)]
          : [...keys, action.key];
      return {
        ...state,
        profile: { ...state.profile, keys: newKeys },
        ui: markConfigDirty(state.ui, 'profile'),
      };
    }

    case 'MOVE_KEY': {
      if (!state.profile) return state;
      const { source, target } = action;
      if (source.tabId === target.tabId && source.keyId === target.keyId) return state;

      const sourceKey = state.profile.keys.find(
        (keyConfig) => keyConfig.tabId === source.tabId && keyConfig.id === source.keyId,
      );
      if (!sourceKey) return state;

      const targetKey = state.profile.keys.find(
        (keyConfig) => keyConfig.tabId === target.tabId && keyConfig.id === target.keyId,
      );
      const movedSource: KeyConfig = { ...sourceKey, tabId: target.tabId, id: target.keyId };
      const movedTarget: KeyConfig | null = targetKey
        ? { ...targetKey, tabId: source.tabId, id: source.keyId }
        : null;
      const keys = state.profile.keys.filter((keyConfig) => {
        const isSource = keyConfig.tabId === source.tabId && keyConfig.id === source.keyId;
        const isTarget = keyConfig.tabId === target.tabId && keyConfig.id === target.keyId;
        return !isSource && !isTarget;
      });

      keys.push(movedSource);
      if (movedTarget) keys.push(movedTarget);

      return {
        ...state,
        profile: { ...state.profile, keys },
        ui: markConfigDirty(state.ui, 'profile'),
      };
    }

    case 'DELETE_KEY': {
      if (!state.profile) return state;
      const keys = state.profile.keys.filter(
        (keyConfig) => !(keyConfig.tabId === action.tabId && keyConfig.id === action.keyId),
      );
      if (keys.length === state.profile.keys.length) return state;
      return {
        ...state,
        profile: { ...state.profile, keys },
        ui: markConfigDirty(state.ui, 'profile'),
      };
    }

    case 'MOVE_TAB': {
      if (!state.profile) return state;
      const { sourceTabId, targetTabId } = action;
      if (sourceTabId === targetTabId) return state;

      const sourceTab = state.profile.tabs.find((tab) => tab.id === sourceTabId);
      const targetTab = state.profile.tabs.find((tab) => tab.id === targetTabId);
      if (!sourceTab || !targetTab) return state;

      const tabs = state.profile.tabs.map((tab) => {
        if (tab.id === sourceTabId) return { ...tab, label: targetTab.label ?? '' };
        if (tab.id === targetTabId) return { ...tab, label: sourceTab.label ?? '' };
        return tab;
      });
      const keys = state.profile.keys.map((keyConfig) => {
        if (keyConfig.tabId === sourceTabId) return { ...keyConfig, tabId: targetTabId };
        if (keyConfig.tabId === targetTabId) return { ...keyConfig, tabId: sourceTabId };
        return keyConfig;
      });
      const activeTabId =
        state.ui.activeTabId === sourceTabId
          ? targetTabId
          : state.ui.activeTabId === targetTabId
            ? sourceTabId
            : state.ui.activeTabId;

      return {
        ...state,
        profile: { ...state.profile, tabs, keys },
        ui: { ...markConfigDirty(state.ui, 'profile'), activeTabId },
      };
    }

    case 'UPDATE_TAB': {
      if (!state.profile) return state;
      const target = state.profile.tabs.find((tab) => tab.id === action.tabId);
      if (!target) return state;
      if (target.label === action.label) return retryFailedSave(state, 'profile');
      const tabs = state.profile.tabs.map((tab) =>
        tab.id === action.tabId ? { ...tab, label: action.label } : tab,
      );
      return {
        ...state,
        profile: { ...state.profile, tabs },
        ui: markConfigDirty(state.ui, 'profile'),
      };
    }

    case 'SET_ACTIVE_TAB':
      if (state.ui.activeTabId === action.tabId) return state;
      return { ...state, ui: { ...state.ui, activeTabId: action.tabId } };

    case 'SET_SEARCH_QUERY':
      if (state.ui.searchQuery === action.query) return state;
      return { ...state, ui: { ...state.ui, searchQuery: action.query } };

    case 'SET_DRAG_DROP_MODE': {
      const shouldUnlockCenter = action.enabled && state.settings?.lockWindowCenter;
      const nextUi = { ...state.ui, isDragDropMode: action.enabled };
      return {
        ...state,
        settings:
          shouldUnlockCenter && state.settings
            ? { ...state.settings, lockWindowCenter: false }
            : state.settings,
        ui: shouldUnlockCenter ? markConfigDirty(nextUi, 'settings') : nextUi,
      };
    }

    case 'SET_MENU_REVEAL_KEY_PRESSED':
      if (state.ui.isMenuRevealKeyPressed === action.pressed) return state;
      return { ...state, ui: { ...state.ui, isMenuRevealKeyPressed: action.pressed } };

    case 'CONFIG_SAVE_FAILED':
      if (!state.ui.isConfigDirty || action.revision !== state.ui.configRevision) return state;
      return { ...state, ui: { ...state.ui, configSaveFailed: true } };

    case 'SET_CONFIG_DIRTY':
      if (action.dirty === true) {
        return { ...state, ui: markConfigDirty(state.ui, action.file ?? 'both') };
      }
      if (
        !state.ui.isConfigDirty ||
        (action.revision !== undefined && action.revision !== state.ui.configRevision)
      ) {
        return state;
      }
      return { ...state, ui: clearPendingConfig(state.ui) };

    case 'SET_ERROR':
      return { ...state, ui: { ...state.ui, error: action.error } };

    case 'OPEN_EDIT_KEY_MODAL':
      return {
        ...state,
        ui: { ...state.ui, modal: { type: 'editKey', key: action.key } },
      };

    case 'OPEN_EDIT_TAB_MODAL':
      return {
        ...state,
        ui: { ...state.ui, modal: { type: 'editTab', tabId: action.tabId } },
      };

    case 'OPEN_HOTKEY_SETTINGS_MODAL':
      return {
        ...state,
        ui: { ...state.ui, modal: { type: 'hotkeySettings' } },
      };

    case 'OPEN_OPTIONS_MODAL':
      return {
        ...state,
        ui: { ...state.ui, modal: { type: 'options' } },
      };

    case 'OPEN_ABOUT_MODAL':
      return {
        ...state,
        ui: { ...state.ui, modal: { type: 'about' } },
      };

    case 'CLOSE_MODAL':
      if (state.ui.modal.type === 'none') return state;
      return {
        ...state,
        ui: { ...state.ui, modal: { type: 'none' } },
      };

    case 'SET_CLIPBOARD':
      return {
        ...state,
        ui: { ...state.ui, clipboardKey: action.key },
      };

    default:
      return state;
  }
}

// ============ Context ============

const StateContext = createContext<AppState | null>(null);
const DispatchContext = createContext<React.Dispatch<Action> | null>(null);

export function AppStateProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, initialState);
  return (
    <StateContext.Provider value={state}>
      <DispatchContext.Provider value={dispatch}>{children}</DispatchContext.Provider>
    </StateContext.Provider>
  );
}

export function useAppState(): AppState {
  const ctx = useContext(StateContext);
  if (!ctx) throw new Error('useAppState must be used within AppStateProvider');
  return ctx;
}

export function useDispatch(): React.Dispatch<Action> {
  const ctx = useContext(DispatchContext);
  if (!ctx) throw new Error('useDispatch must be used within AppStateProvider');
  return ctx;
}
