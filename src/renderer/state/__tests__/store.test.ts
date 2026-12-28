import { DEFAULT_HIDE_ELEMENTS } from '../../../shared/constants';
import type { AppSettings, KeyboardProfile } from '../../../shared/types';
import { initialState, reducer } from '../store';

const settings: AppSettings = {
  hotkey: { modifiers: ['Alt'], key: '`' },
  menuRevealKey: 'Alt',
  activeTabOnShow: 'lastUsed',
  activeProfilePath: 'C:\\tmp\\keyboard.yaml',
  lockWindowCenter: false,
  launchOnStartup: false,
  startInTray: false,
  theme: 'system',
  language: 'zh-CN',
  customStyle: 'default',
  windowSizeRatio: { width: 1000 / 1920, height: 600 / 1080 },
  hideElements: { ...DEFAULT_HIDE_ELEMENTS },
};

const profile: KeyboardProfile = {
  tabs: [
    { id: '1', label: 'One' },
    { id: '2', label: 'Two' },
  ],
  keys: [
    { tabId: '1', id: 'Q', label: 'Alpha', filePath: 'C:\\Alpha.exe' },
    { tabId: '1', id: 'W', label: 'Beta', filePath: 'C:\\Beta.exe' },
    { tabId: '2', id: 'Q', label: 'Gamma', filePath: 'C:\\Gamma.exe' },
  ],
};

describe('store reducer', () => {
  it('does not dirty the configuration for repeated edits or missing targets', () => {
    const loaded = reducer(initialState, { type: 'SET_CONFIG', settings, profile });
    expect(reducer(loaded, { type: 'UPDATE_SETTINGS', settings: { theme: 'system' } })).toBe(
      loaded,
    );
    expect(reducer(loaded, { type: 'UPDATE_KEY', key: { ...profile.keys[0] } })).toBe(loaded);
    expect(reducer(loaded, { type: 'DELETE_KEY', tabId: '1', keyId: 'Z' })).toBe(loaded);
    expect(reducer(loaded, { type: 'UPDATE_TAB', tabId: '1', label: 'One' })).toBe(loaded);
    expect(reducer(loaded, { type: 'UPDATE_TAB', tabId: '3', label: 'Unknown' })).toBe(loaded);
  });

  it('never lets an old acknowledgement clear an edit to a newly loaded profile', () => {
    const loaded = reducer(initialState, { type: 'SET_CONFIG', settings, profile });
    const previous = reducer(loaded, { type: 'UPDATE_TAB', tabId: '1', label: 'Previous' });
    const switched = reducer(previous, {
      type: 'SET_CONFIG',
      settings: { ...settings, activeProfilePath: 'next.yaml' },
      profile,
    });
    const current = reducer(switched, { type: 'UPDATE_TAB', tabId: '1', label: 'Current' });
    const staleAck = reducer(current, {
      type: 'SET_CONFIG_DIRTY',
      dirty: false,
      revision: previous.ui.configRevision,
    });
    expect(staleAck).toBe(current);
    expect(staleAck.ui.isConfigDirty).toBe(true);
  });

  it('keeps the same snapshot when a UI event repeats the current value', () => {
    const loaded = reducer(initialState, { type: 'SET_CONFIG', settings, profile });
    expect(reducer(loaded, { type: 'SET_ACTIVE_TAB', tabId: '1' })).toBe(loaded);
    expect(reducer(loaded, { type: 'SET_SEARCH_QUERY', query: '' })).toBe(loaded);
    expect(reducer(loaded, { type: 'CLOSE_MODAL' })).toBe(loaded);

    const pressed = reducer(loaded, { type: 'SET_MENU_REVEAL_KEY_PRESSED', pressed: true });
    expect(pressed.ui.isMenuRevealKeyPressed).toBe(true);
    expect(reducer(pressed, { type: 'SET_MENU_REVEAL_KEY_PRESSED', pressed: true })).toBe(pressed);
  });

  it('keeps drag/drop runtime-only on config load unless center lock is enabled', () => {
    const runtimeDragState = {
      ...initialState,
      ui: { ...initialState.ui, isDragDropMode: true },
    };
    const dragState = reducer(initialState, {
      type: 'SET_CONFIG',
      settings: { ...settings, lockWindowCenter: false },
      profile,
    });
    const preservedDragState = reducer(runtimeDragState, {
      type: 'SET_CONFIG',
      settings: { ...settings, lockWindowCenter: false },
      profile,
    });
    const lockState = reducer(runtimeDragState, {
      type: 'SET_CONFIG',
      settings: { ...settings, lockWindowCenter: true },
      profile,
    });

    expect(dragState.ui.isDragDropMode).toBe(false);
    expect(preservedDragState.ui.isDragDropMode).toBe(true);
    expect(lockState.ui.isDragDropMode).toBe(false);
  });

  it('turns off drag/drop mode when lock center is enabled', () => {
    const loaded = reducer(
      { ...initialState, ui: { ...initialState.ui, isDragDropMode: true } },
      { type: 'SET_CONFIG', settings, profile },
    );
    const locked = reducer(loaded, {
      type: 'UPDATE_SETTINGS',
      settings: { lockWindowCenter: true },
    });

    expect(locked.settings?.lockWindowCenter).toBe(true);
    expect(locked.ui.isDragDropMode).toBe(false);
  });

  it('turns off lock center when drag/drop mode is enabled', () => {
    const loaded = reducer(initialState, {
      type: 'SET_CONFIG',
      settings: { ...settings, lockWindowCenter: true },
      profile,
    });
    const dragDrop = reducer(loaded, {
      type: 'SET_DRAG_DROP_MODE',
      enabled: true,
    });

    expect(dragDrop.ui.isDragDropMode).toBe(true);
    expect(dragDrop.settings?.lockWindowCenter).toBe(false);
    expect(dragDrop.ui.isConfigDirty).toBe(true);
  });

  it('does not turn on center lock when drag/drop mode is disabled', () => {
    const loaded = reducer(
      {
        ...initialState,
        ui: { ...initialState.ui, isDragDropMode: true },
      },
      {
        type: 'SET_CONFIG',
        settings: { ...settings, lockWindowCenter: false },
        profile,
      },
    );
    const dragDrop = reducer(loaded, {
      type: 'SET_DRAG_DROP_MODE',
      enabled: false,
    });

    expect(dragDrop.ui.isDragDropMode).toBe(false);
    expect(dragDrop.settings?.lockWindowCenter).toBe(false);
  });

  it('preserves the selected modern style when only language changes', () => {
    const loaded = reducer(initialState, {
      type: 'SET_CONFIG',
      settings: { ...settings, customStyle: 'modern' },
      profile,
    });
    const languageChanged = reducer(loaded, {
      type: 'UPDATE_SETTINGS',
      settings: { language: 'en' },
    });

    expect(languageChanged.settings?.language).toBe('en');
    expect(languageChanged.settings?.customStyle).toBe('modern');
  });

  it('swaps configured keys when a key is moved onto another configured key', () => {
    const loaded = reducer(initialState, { type: 'SET_CONFIG', settings, profile });
    const moved = reducer(loaded, {
      type: 'MOVE_KEY',
      source: { tabId: '1', keyId: 'Q' },
      target: { tabId: '1', keyId: 'W' },
    });

    expect(moved.profile?.keys).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ tabId: '1', id: 'Q', label: 'Beta' }),
        expect.objectContaining({ tabId: '1', id: 'W', label: 'Alpha' }),
      ]),
    );
    expect(moved.ui.isConfigDirty).toBe(true);
  });

  it('swaps tab labels and key ownership when a tab is moved onto another tab', () => {
    const loaded = reducer(
      {
        ...initialState,
        ui: { ...initialState.ui, activeTabId: '1' },
      },
      { type: 'SET_CONFIG', settings, profile },
    );
    const moved = reducer(loaded, {
      type: 'MOVE_TAB',
      sourceTabId: '1',
      targetTabId: '2',
    });

    expect(moved.profile?.tabs).toEqual([
      { id: '1', label: 'Two' },
      { id: '2', label: 'One' },
    ]);
    expect(moved.profile?.keys).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ tabId: '2', id: 'Q', label: 'Alpha' }),
        expect.objectContaining({ tabId: '1', id: 'Q', label: 'Gamma' }),
      ]),
    );
    expect(moved.ui.activeTabId).toBe('2');
    expect(moved.ui.isConfigDirty).toBe(true);
  });
});
