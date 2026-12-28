import { act, renderHook, waitFor } from '@testing-library/react';

import { DEFAULT_HIDE_ELEMENTS } from '../../../shared/constants';
import type { AppSettings, KeyboardProfile } from '../../../shared/types';
import i18n from '../../i18n';
import { type Action, AppStateProvider, useAppState, useDispatch } from '../../state/store';
import { useConfigSync } from '../useConfigSync';

// Mock electronAPI
const mockSaveSettings = jest.fn();
const mockSaveProfile = jest.fn();

beforeAll(() => {
  (
    window as unknown as {
      electronAPI: { saveSettings: typeof mockSaveSettings; saveProfile: typeof mockSaveProfile };
    }
  ).electronAPI = {
    saveSettings: mockSaveSettings,
    saveProfile: mockSaveProfile,
  };
});

beforeEach(() => {
  mockSaveSettings.mockReset().mockResolvedValue(undefined);
  mockSaveProfile.mockReset().mockResolvedValue(undefined);
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const mockSettings: AppSettings = {
  activeProfilePath: '/path/to/profile.yaml',
  hotkey: { modifiers: ['Command', 'Shift'], key: 'Space' },
  menuRevealKey: 'Alt',
  activeTabOnShow: 'lastUsed',
  lockWindowCenter: false,
  launchOnStartup: false,
  startInTray: false,
  theme: 'system',
  language: 'zh-CN',
  customStyle: 'default',
  windowSizeRatio: { width: 1000 / 1920, height: 600 / 1080 },
  hideElements: { ...DEFAULT_HIDE_ELEMENTS },
};

const mockProfile: KeyboardProfile = {
  tabs: [{ id: '1', label: 'Tab 1' }],
  keys: [],
};

function createDeferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });

  return { promise, resolve, reject };
}

function renderLoadedSync() {
  const { result } = renderHook(
    () => ({
      state: useAppState(),
      dispatch: useDispatch(),
      flush: useConfigSync(),
    }),
    { wrapper: AppStateProvider },
  );
  act(() => {
    result.current.dispatch({ type: 'SET_CONFIG', settings: mockSettings, profile: mockProfile });
  });
  return result;
}

async function expireDebounce() {
  await act(async () => {
    jest.advanceTimersByTime(1000);
  });
}

describe('useConfigSync', () => {
  it('should not save on first render', () => {
    renderHook(() => useConfigSync(), {
      wrapper: AppStateProvider,
    });

    act(() => {
      jest.advanceTimersByTime(2000);
    });

    expect(mockSaveSettings).not.toHaveBeenCalled();
    expect(mockSaveProfile).not.toHaveBeenCalled();
  });

  it('should not save when isConfigDirty is false', () => {
    let capturedDispatch: ReturnType<typeof useDispatch>;

    const { rerender } = renderHook(
      () => {
        const dispatch = useDispatch();
        capturedDispatch = dispatch;
        useConfigSync();
      },
      { wrapper: AppStateProvider },
    );

    // Set config but don't mark as dirty
    act(() => {
      capturedDispatch!({ type: 'SET_CONFIG', settings: mockSettings, profile: mockProfile });
    });

    rerender();

    act(() => {
      jest.advanceTimersByTime(2000);
    });

    expect(mockSaveSettings).not.toHaveBeenCalled();
    expect(mockSaveProfile).not.toHaveBeenCalled();
  });

  it('does not drive i18next from persisted settings language', async () => {
    const changeLanguageSpy = jest.spyOn(i18n, 'changeLanguage');
    let capturedDispatch: ReturnType<typeof useDispatch>;

    const { rerender } = renderHook(
      () => {
        const dispatch = useDispatch();
        capturedDispatch = dispatch;
        useConfigSync();
      },
      { wrapper: AppStateProvider },
    );

    act(() => {
      capturedDispatch!({ type: 'SET_CONFIG', settings: mockSettings, profile: mockProfile });
    });
    rerender();

    await act(async () => {
      await i18n.changeLanguage('en');
    });
    changeLanguageSpy.mockClear();
    rerender();

    expect(changeLanguageSpy).not.toHaveBeenCalled();
  });

  it('does not force i18next when loaded settings omit language', () => {
    const settingsWithoutLanguage: AppSettings = { ...mockSettings };
    delete settingsWithoutLanguage.language;
    const changeLanguageSpy = jest.spyOn(i18n, 'changeLanguage');
    let capturedDispatch: ReturnType<typeof useDispatch>;

    const { rerender } = renderHook(
      () => {
        const dispatch = useDispatch();
        capturedDispatch = dispatch;
        useConfigSync();
      },
      { wrapper: AppStateProvider },
    );

    act(() => {
      capturedDispatch!({
        type: 'SET_CONFIG',
        settings: settingsWithoutLanguage,
        profile: mockProfile,
      });
    });
    rerender();

    expect(changeLanguageSpy).not.toHaveBeenCalled();
  });

  it('should not save when settings is null', () => {
    let capturedDispatch: ReturnType<typeof useDispatch>;

    const { rerender } = renderHook(
      () => {
        const dispatch = useDispatch();
        capturedDispatch = dispatch;
        useConfigSync();
      },
      { wrapper: AppStateProvider },
    );

    // Mark as dirty but settings is null
    act(() => {
      capturedDispatch!({ type: 'SET_CONFIG_DIRTY', dirty: true });
    });

    rerender();

    act(() => {
      jest.advanceTimersByTime(2000);
    });

    expect(mockSaveSettings).not.toHaveBeenCalled();
    expect(mockSaveProfile).not.toHaveBeenCalled();
  });

  it('saves only settings after one second when the theme changes', async () => {
    let capturedDispatch: ReturnType<typeof useDispatch>;

    mockSaveSettings.mockResolvedValue(undefined);
    mockSaveProfile.mockResolvedValue(undefined);

    const { rerender } = renderHook(
      () => {
        const dispatch = useDispatch();
        capturedDispatch = dispatch;
        useConfigSync();
      },
      { wrapper: AppStateProvider },
    );

    // First set config
    act(() => {
      capturedDispatch!({ type: 'SET_CONFIG', settings: mockSettings, profile: mockProfile });
    });

    rerender();

    // Then update settings (which marks as dirty)
    act(() => {
      capturedDispatch!({ type: 'UPDATE_SETTINGS', settings: { theme: 'dark' } });
    });

    rerender();

    // Advance timer by 999ms - should not save yet
    act(() => {
      jest.advanceTimersByTime(999);
    });

    expect(mockSaveSettings).not.toHaveBeenCalled();

    // Advance timer by 1ms more - should trigger save
    await act(async () => {
      jest.advanceTimersByTime(1);
      await Promise.resolve();
    });

    expect(mockSaveSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        activeProfilePath: '/path/to/profile.yaml',
        theme: 'dark',
      }),
    );
    expect(mockSaveProfile).not.toHaveBeenCalled();
  });

  it('should debounce multiple changes', async () => {
    let capturedDispatch: ReturnType<typeof useDispatch>;

    mockSaveSettings.mockResolvedValue(undefined);
    mockSaveProfile.mockResolvedValue(undefined);

    const { rerender } = renderHook(
      () => {
        const dispatch = useDispatch();
        capturedDispatch = dispatch;
        useConfigSync();
      },
      { wrapper: AppStateProvider },
    );

    // Set initial config
    act(() => {
      capturedDispatch!({ type: 'SET_CONFIG', settings: mockSettings, profile: mockProfile });
    });

    rerender();

    // Make first change
    act(() => {
      capturedDispatch!({ type: 'UPDATE_SETTINGS', settings: { theme: 'dark' } });
    });

    rerender();

    // Wait 500ms
    act(() => {
      jest.advanceTimersByTime(500);
    });

    // Make second change (should reset timer)
    act(() => {
      capturedDispatch!({ type: 'UPDATE_SETTINGS', settings: { theme: 'light' } });
    });

    rerender();

    // Wait another 500ms - total 1000ms from first change but only 500ms from second
    act(() => {
      jest.advanceTimersByTime(500);
    });

    // Should not have saved yet
    expect(mockSaveSettings).not.toHaveBeenCalled();

    // Wait remaining 500ms
    await act(async () => {
      jest.advanceTimersByTime(500);
      await Promise.resolve();
    });

    // Now should have saved once with final state
    expect(mockSaveSettings).toHaveBeenCalledTimes(1);
    expect(mockSaveSettings).toHaveBeenCalledWith(expect.objectContaining({ theme: 'light' }));
    expect(mockSaveProfile).not.toHaveBeenCalled();
  });

  it('should set error on save failure', async () => {
    let capturedDispatch: ReturnType<typeof useDispatch>;
    let capturedState: ReturnType<typeof useAppState>;

    mockSaveSettings.mockRejectedValue(new Error('Save failed'));

    const { rerender } = renderHook(
      () => {
        const state = useAppState();
        const dispatch = useDispatch();
        capturedState = state;
        capturedDispatch = dispatch;
        useConfigSync();
      },
      { wrapper: AppStateProvider },
    );

    // Set config and mark dirty
    act(() => {
      capturedDispatch!({ type: 'SET_CONFIG', settings: mockSettings, profile: mockProfile });
    });

    rerender();

    act(() => {
      capturedDispatch!({ type: 'UPDATE_SETTINGS', settings: { theme: 'dark' } });
    });

    rerender();

    // Trigger save
    await act(async () => {
      jest.advanceTimersByTime(1000);
      await Promise.resolve();
      await Promise.resolve(); // Extra tick for error handling
    });

    rerender();

    await waitFor(() => {
      expect(capturedState!.ui.error).toBe(i18n.t('errors.failedToSaveConfiguration'));
    });
  });

  it('should clear dirty flag on successful save', async () => {
    let capturedDispatch: ReturnType<typeof useDispatch>;
    let capturedState: ReturnType<typeof useAppState>;

    mockSaveSettings.mockResolvedValue(undefined);
    mockSaveProfile.mockResolvedValue(undefined);

    const { rerender } = renderHook(
      () => {
        const state = useAppState();
        const dispatch = useDispatch();
        capturedState = state;
        capturedDispatch = dispatch;
        useConfigSync();
      },
      { wrapper: AppStateProvider },
    );

    // Set config and mark dirty
    act(() => {
      capturedDispatch!({ type: 'SET_CONFIG', settings: mockSettings, profile: mockProfile });
    });

    rerender();

    act(() => {
      capturedDispatch!({ type: 'UPDATE_SETTINGS', settings: { theme: 'dark' } });
    });

    rerender();

    expect(capturedState!.ui.isConfigDirty).toBe(true);

    // Trigger save
    await act(async () => {
      jest.advanceTimersByTime(1000);
      await Promise.resolve();
      await Promise.resolve();
    });

    rerender();

    await waitFor(() => {
      expect(capturedState!.ui.isConfigDirty).toBe(false);
    });
  });

  it('keeps dirty and saves the latest edit when an older save finishes late', async () => {
    let capturedDispatch: ReturnType<typeof useDispatch>;
    let capturedState: ReturnType<typeof useAppState>;
    const firstSettingsSave = createDeferred<void>();

    mockSaveSettings.mockImplementationOnce(() => firstSettingsSave.promise);
    mockSaveSettings.mockResolvedValue(undefined);
    mockSaveProfile.mockResolvedValue(undefined);

    const { rerender } = renderHook(
      () => {
        const state = useAppState();
        const dispatch = useDispatch();
        capturedState = state;
        capturedDispatch = dispatch;
        useConfigSync();
      },
      { wrapper: AppStateProvider },
    );

    act(() => {
      capturedDispatch!({ type: 'SET_CONFIG', settings: mockSettings, profile: mockProfile });
    });
    rerender();

    act(() => {
      capturedDispatch!({ type: 'UPDATE_SETTINGS', settings: { theme: 'dark' } });
    });
    rerender();

    await act(async () => {
      jest.advanceTimersByTime(1000);
      await Promise.resolve();
    });

    expect(mockSaveSettings).toHaveBeenCalledTimes(1);
    expect(mockSaveSettings).toHaveBeenCalledWith(
      expect.objectContaining({ theme: 'dark', customStyle: 'default' }),
    );

    act(() => {
      capturedDispatch!({ type: 'UPDATE_SETTINGS', settings: { customStyle: 'modern' } });
    });
    rerender();

    await act(async () => {
      firstSettingsSave.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    rerender();

    expect(capturedState!.ui.isConfigDirty).toBe(true);

    await act(async () => {
      jest.advanceTimersByTime(1000);
      await Promise.resolve();
      await Promise.resolve();
    });
    rerender();

    await waitFor(() => {
      expect(capturedState!.ui.isConfigDirty).toBe(false);
    });
    expect(mockSaveSettings).toHaveBeenCalledTimes(2);
    expect(mockSaveSettings).toHaveBeenLastCalledWith(
      expect.objectContaining({ theme: 'dark', customStyle: 'modern' }),
    );
    expect(mockSaveProfile).not.toHaveBeenCalled();
  });

  it('saves a profile edit to the active path without applying unrelated settings', async () => {
    const result = renderLoadedSync();
    act(() => {
      result.current.dispatch({ type: 'UPDATE_TAB', tabId: '1', label: 'Work' });
    });
    await expireDebounce();

    expect(mockSaveSettings).not.toHaveBeenCalled();
    expect(mockSaveProfile).toHaveBeenCalledTimes(1);
    expect(mockSaveProfile).toHaveBeenCalledWith(
      { tabs: [{ id: '1', label: 'Work' }], keys: [] },
      mockSettings.activeProfilePath,
    );
    expect(result.current.state.ui.isConfigDirty).toBe(false);
  });

  it('flushes both edited files before a menu operation and cancels the timer', async () => {
    const result = renderLoadedSync();
    await act(async () => {
      await result.current.flush();
    });
    expect(mockSaveSettings).not.toHaveBeenCalled();
    expect(mockSaveProfile).not.toHaveBeenCalled();

    act(() => {
      result.current.dispatch({ type: 'UPDATE_TAB', tabId: '1', label: 'Work' });
      result.current.dispatch({ type: 'UPDATE_SETTINGS', settings: { theme: 'light' } });
    });
    await act(async () => {
      await result.current.flush();
    });
    expect(result.current.state.ui.isConfigDirty).toBe(false);
    expect(mockSaveSettings).toHaveBeenCalledTimes(1);
    expect(mockSaveProfile).toHaveBeenCalledTimes(1);
    await expireDebounce();
    expect(mockSaveSettings).toHaveBeenCalledTimes(1);
    expect(mockSaveProfile).toHaveBeenCalledTimes(1);
  });

  it('shares an in-flight autosave with an immediate menu flush', async () => {
    const result = renderLoadedSync();
    const saving = createDeferred();
    mockSaveProfile.mockReturnValueOnce(saving.promise);
    act(() => {
      result.current.dispatch({ type: 'UPDATE_TAB', tabId: '1', label: 'Work' });
    });
    await expireDebounce();

    const flushed = jest.fn();
    const menu = result.current.flush().then(flushed);
    expect(mockSaveProfile).toHaveBeenCalledTimes(1);
    expect(result.current.state.ui.isConfigDirty).toBe(true);
    expect(flushed).not.toHaveBeenCalled();
    await act(async () => {
      saving.resolve();
      await menu;
    });
    expect(mockSaveProfile).toHaveBeenCalledTimes(1);
    expect(flushed).toHaveBeenCalledTimes(1);
    expect(result.current.state.ui.isConfigDirty).toBe(false);
  });

  it('returns the latest persisted snapshot when an edit arrives during a menu flush', async () => {
    const result = renderLoadedSync();
    const saving = createDeferred();
    mockSaveSettings.mockReturnValueOnce(saving.promise);
    act(() => {
      result.current.dispatch({ type: 'UPDATE_SETTINGS', settings: { theme: 'dark' } });
    });
    const menuFlush = result.current.flush();
    act(() => {
      result.current.dispatch({ type: 'UPDATE_TAB', tabId: '1', label: 'Latest' });
    });
    await act(async () => {
      saving.resolve();
      const snapshot = await menuFlush;
      expect(snapshot?.settings.theme).toBe('dark');
      expect(snapshot?.profile.tabs[0].label).toBe('Latest');
    });
    expect(mockSaveSettings).toHaveBeenCalledTimes(1);
    expect(mockSaveProfile).toHaveBeenCalledWith(
      result.current.state.profile,
      mockSettings.activeProfilePath,
    );
    expect(result.current.state.ui.isConfigDirty).toBe(false);
  });

  it('does not re-save a completed copy when its source snapshot stayed current', async () => {
    const result = renderLoadedSync();
    const snapshot = await result.current.flush();
    act(() =>
      result.current.dispatch({ type: 'PROFILE_SAVED_AS', ...snapshot!, filePath: 'copy.yaml' }),
    );
    await expireDebounce();
    expect(result.current.state.settings?.activeProfilePath).toBe('copy.yaml');
    expect(result.current.state.profile).toBe(mockProfile);
    expect(result.current.state.ui.isConfigDirty).toBe(false);
    expect(mockSaveSettings).not.toHaveBeenCalled();
    expect(mockSaveProfile).not.toHaveBeenCalled();
  });

  it('keeps a queued window resize when an open command commits in the same React batch', async () => {
    const result = renderLoadedSync();
    const source = await result.current.flush();
    const target = { tabs: [{ id: '1', label: 'Other' }], keys: [] };
    const windowSizeRatio = { width: 0.625, height: 0.5 };
    act(() => {
      result.current.dispatch({ type: 'UPDATE_SETTINGS', settings: { windowSizeRatio } });
      result.current.dispatch({
        type: 'PROFILE_OPENED',
        source: source!,
        conflictError: 'Changed during switch',
        settings: { ...mockSettings, activeProfilePath: 'other.yaml' },
        profile: target,
      });
    });
    await expireDebounce();
    expect(result.current.state.profile).toBe(target);
    expect(result.current.state.ui.error).toBeNull();
    expect(mockSaveSettings).toHaveBeenCalledWith({
      ...mockSettings,
      activeProfilePath: 'other.yaml',
      windowSizeRatio,
    });
    expect(mockSaveProfile).not.toHaveBeenCalled();
  });

  it('stays on the source when a queued binding edit would otherwise land in the wrong file', async () => {
    const result = renderLoadedSync();
    const source = await result.current.flush();
    act(() => {
      result.current.dispatch({ type: 'UPDATE_TAB', tabId: '1', label: 'Late source edit' });
      result.current.dispatch({
        type: 'PROFILE_OPENED',
        source: source!,
        conflictError: 'Changed during switch',
        settings: { ...mockSettings, activeProfilePath: 'other.yaml' },
        profile: { tabs: [], keys: [] },
      });
    });
    expect(result.current.state.ui.error).toBe('Changed during switch');
    expect(result.current.state.settings).toBe(mockSettings);
    await expireDebounce();
    expect(mockSaveSettings).toHaveBeenCalledWith(mockSettings);
    expect(mockSaveProfile).toHaveBeenCalledTimes(1);
    expect(mockSaveProfile).toHaveBeenCalledWith(
      { tabs: [{ id: '1', label: 'Late source edit' }], keys: [] },
      mockSettings.activeProfilePath,
    );
    expect(result.current.state.ui.isConfigDirty).toBe(false);
  });

  it('retains edits committed while Save As is writing the selected copy', async () => {
    const result = renderLoadedSync();
    const filePath = 'copy.yaml';
    const snapshot = await result.current.flush();
    act(() => {
      result.current.dispatch({ type: 'UPDATE_TAB', tabId: '1', label: 'Late edit' });
      result.current.dispatch({ type: 'PROFILE_SAVED_AS', ...snapshot!, filePath });
    });
    expect(result.current.state.ui.isConfigDirty).toBe(true);
    expect(result.current.state.settings?.activeProfilePath).toBe(filePath);
    expect(result.current.state.profile?.tabs[0].label).toBe('Late edit');
    await expireDebounce();
    expect(mockSaveProfile).toHaveBeenCalledTimes(1);
    expect(mockSaveProfile).toHaveBeenCalledWith(result.current.state.profile, filePath);
    expect(mockSaveSettings).not.toHaveBeenCalled();
    expect(result.current.state.ui.isConfigDirty).toBe(false);
  });

  it('does not lose an in-flight settings change or write it back to the old path after Save As', async () => {
    const result = renderLoadedSync();
    const snapshot = await result.current.flush();
    const saving = createDeferred();
    mockSaveSettings.mockReturnValueOnce(saving.promise);
    act(() => {
      result.current.dispatch({ type: 'UPDATE_SETTINGS', settings: { theme: 'dark' } });
    });
    await expireDebounce();
    const filePath = 'new-location.yaml';
    act(() => result.current.dispatch({ type: 'PROFILE_SAVED_AS', ...snapshot!, filePath }));
    await expireDebounce();
    expect(mockSaveSettings).toHaveBeenCalledTimes(1);
    await act(async () => saving.resolve());
    expect(mockSaveSettings).toHaveBeenLastCalledWith(
      expect.objectContaining({ theme: 'dark', activeProfilePath: filePath }),
    );
    expect(mockSaveProfile).not.toHaveBeenCalled();
    expect(result.current.state.ui.isConfigDirty).toBe(false);
  });

  it('keeps the newest profile on disk when the first settings response is delayed', async () => {
    const result = renderLoadedSync();
    const saving = createDeferred();
    mockSaveSettings.mockReturnValueOnce(saving.promise);
    act(() => {
      result.current.dispatch({ type: 'UPDATE_SETTINGS', settings: { theme: 'dark' } });
      result.current.dispatch({ type: 'UPDATE_TAB', tabId: '1', label: 'Older' });
    });
    await expireDebounce();
    act(() => {
      result.current.dispatch({ type: 'UPDATE_TAB', tabId: '1', label: 'Latest' });
    });
    await expireDebounce();

    await act(async () => {
      saving.resolve();
    });
    expect(mockSaveSettings).toHaveBeenCalledTimes(1);
    expect(mockSaveProfile).toHaveBeenLastCalledWith(
      { tabs: [{ id: '1', label: 'Latest' }], keys: [] },
      mockSettings.activeProfilePath,
    );
    expect(result.current.state.ui.isConfigDirty).toBe(false);
  });

  it('retries only unconfirmed files after a partial save failure', async () => {
    const result = renderLoadedSync();
    mockSaveProfile.mockRejectedValueOnce(new Error('Disk full'));
    act(() => {
      result.current.dispatch({ type: 'UPDATE_SETTINGS', settings: { theme: 'light' } });
      result.current.dispatch({ type: 'UPDATE_TAB', tabId: '1', label: 'Work' });
    });
    await expireDebounce();
    expect(result.current.state.ui.isConfigDirty).toBe(true);
    expect(result.current.state.ui.error).toBe(i18n.t('errors.failedToSaveConfiguration'));
    await act(async () => {
      await result.current.flush();
    });
    expect(mockSaveSettings).toHaveBeenCalledTimes(1);
    expect(mockSaveProfile).toHaveBeenCalledTimes(2);
    expect(result.current.state.ui.isConfigDirty).toBe(false);
  });

  it('retries an unchanged key after a manual flush fails without rewriting confirmed settings', async () => {
    const result = renderLoadedSync();
    const key = { tabId: '1', id: 'Q', label: 'Example', filePath: 'app.exe' };
    mockSaveProfile.mockRejectedValueOnce(new Error('Disk full'));
    act(() => {
      result.current.dispatch({ type: 'UPDATE_SETTINGS', settings: { theme: 'light' } });
      result.current.dispatch({ type: 'UPDATE_KEY', key });
    });
    await act(async () => {
      await expect(result.current.flush()).rejects.toThrow('Disk full');
    });
    await expireDebounce();
    expect(mockSaveProfile).toHaveBeenCalledTimes(1);
    act(() => result.current.dispatch({ type: 'UPDATE_KEY', key: { ...key } }));
    await expireDebounce();
    expect(mockSaveSettings).toHaveBeenCalledTimes(1);
    expect(mockSaveProfile).toHaveBeenCalledTimes(2);
    expect(result.current.state.ui.isConfigDirty).toBe(false);
  });

  it.each<[Action, typeof mockSaveProfile]>([
    [{ type: 'UPDATE_SETTINGS', settings: { theme: 'dark' } }, mockSaveSettings],
    [{ type: 'UPDATE_TAB', tabId: '1', label: 'Work' }, mockSaveProfile],
    [
      { type: 'UPDATE_KEY', key: { tabId: '1', id: 'Q', label: 'Example', filePath: 'app.exe' } },
      mockSaveProfile,
    ],
  ])('retries %j with identical content only after a failed write', async (action, write) => {
    const result = renderLoadedSync();
    const first = createDeferred();
    write.mockReturnValueOnce(first.promise);
    act(() => result.current.dispatch(action));
    await expireDebounce();
    const saving = result.current.state;
    act(() => result.current.dispatch(action));
    expect(result.current.state).toBe(saving);
    await expireDebounce();
    expect(write).toHaveBeenCalledTimes(1);

    await act(async () => first.reject(new Error('Disk full')));
    act(() => result.current.dispatch({ type: 'SET_ERROR', error: null }));
    await expireDebounce();
    expect(write).toHaveBeenCalledTimes(1);
    expect(result.current.state.ui.isConfigDirty).toBe(true);
    act(() => result.current.dispatch(action));
    await expireDebounce();
    expect(write).toHaveBeenCalledTimes(2);
    expect(result.current.state.ui.isConfigDirty).toBe(false);
    const saved = result.current.state;
    act(() => result.current.dispatch(action));
    expect(result.current.state).toBe(saved);
    await expireDebounce();
    expect(write).toHaveBeenCalledTimes(2);
  });

  it('retries failed settings with queued edits without surfacing an obsolete error', async () => {
    const result = renderLoadedSync();
    const saving = createDeferred();
    mockSaveSettings.mockReturnValueOnce(saving.promise);
    act(() => {
      result.current.dispatch({ type: 'UPDATE_SETTINGS', settings: { theme: 'dark' } });
    });
    await expireDebounce();
    act(() => {
      result.current.dispatch({ type: 'UPDATE_TAB', tabId: '1', label: 'Latest' });
    });
    await expireDebounce();
    await act(async () => {
      saving.reject(new Error('First save failed'));
    });

    expect(mockSaveSettings).toHaveBeenCalledTimes(2);
    expect(mockSaveProfile).toHaveBeenCalledTimes(1);
    expect(result.current.state.ui.isConfigDirty).toBe(false);
    expect(result.current.state.ui.error).toBeNull();
  });

  it('should cleanup timer on unmount', () => {
    let capturedDispatch: ReturnType<typeof useDispatch>;

    const { rerender, unmount } = renderHook(
      () => {
        const dispatch = useDispatch();
        capturedDispatch = dispatch;
        useConfigSync();
      },
      { wrapper: AppStateProvider },
    );

    // Set config and mark dirty
    act(() => {
      capturedDispatch!({ type: 'SET_CONFIG', settings: mockSettings, profile: mockProfile });
    });

    rerender();

    act(() => {
      capturedDispatch!({ type: 'UPDATE_SETTINGS', settings: { theme: 'dark' } });
    });

    rerender();

    // Unmount before timer fires
    unmount();

    // Advance timer
    act(() => {
      jest.advanceTimersByTime(2000);
    });

    // Should not have saved because timer was cleared
    expect(mockSaveSettings).not.toHaveBeenCalled();
    expect(mockSaveProfile).not.toHaveBeenCalled();
  });
});
