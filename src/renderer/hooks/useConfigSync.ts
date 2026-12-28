import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import type { AppSettings, KeyboardProfile } from '../../shared/types';
import i18n from '../i18n';
import { type AppState, type ConfigSnapshot, useAppState, useDispatch } from '../state/store';

// Autosave and menu flushes share this queue for the lifetime of one app instance.
// Acknowledgements guard the UI, but only ordered writes protect the file on disk.
function createConfigWriter() {
  let inFlight: { revision: number; promise: Promise<void> } | undefined;
  const saved = { settings: 0, profile: 0 };

  return (
    settings: AppSettings,
    profile: KeyboardProfile,
    pending: AppState['ui']['pendingConfig'],
    revision: number,
  ) => {
    if (inFlight?.revision === revision) return inFlight.promise;

    const write = async () => {
      if (pending.settings && pending.settings > saved.settings) {
        await window.electronAPI.saveSettings(settings);
        saved.settings = pending.settings;
      }
      if (pending.profile && pending.profile > saved.profile) {
        await window.electronAPI.saveProfile(profile, settings.activeProfilePath);
        saved.profile = pending.profile;
      }
    };

    // A failed write must not block newer edits or an explicit retry.
    const promise = inFlight ? inFlight.promise.then(write, write) : write();
    inFlight = { revision, promise };
    const clear = () => {
      if (inFlight?.promise === promise) inFlight = undefined;
    };
    void promise.then(clear, clear);
    return promise;
  };
}

export type FlushCurrentConfig = () => Promise<ConfigSnapshot | null>;

export function useConfigSync(): FlushCurrentConfig {
  const { settings, profile, ui } = useAppState();
  const { isConfigDirty, configSaveFailed, configRevision, pendingConfig } = ui;
  const dispatch = useDispatch();
  const [save] = useState(createConfigWriter);

  const flushRevision = useCallback(async () => {
    if (!settings || !profile) return null;
    if (isConfigDirty) {
      try {
        await save(settings, profile, pendingConfig, configRevision);
      } catch (error) {
        dispatch({ type: 'CONFIG_SAVE_FAILED', revision: configRevision });
        throw error;
      }
      dispatch({ type: 'SET_CONFIG_DIRTY', dirty: false, revision: configRevision });
    }
    return { settings, profile };
  }, [isConfigDirty, settings, profile, pendingConfig, configRevision, save, dispatch]);

  const latest = useRef(flushRevision);
  useLayoutEffect(() => {
    latest.current = flushRevision;
  }, [flushRevision]);

  useEffect(() => {
    if (!isConfigDirty || configSaveFailed || !settings || !profile) return;
    const timer = setTimeout(() => {
      void flushRevision().catch(() => {
        if (latest.current === flushRevision) {
          dispatch({ type: 'SET_ERROR', error: i18n.t('errors.failedToSaveConfiguration') });
        }
      });
    }, 1000);

    return () => clearTimeout(timer);
  }, [isConfigDirty, configSaveFailed, settings, profile, flushRevision, dispatch]);

  // A menu operation can outlive its render while waiting for IPC or a native dialog.
  return useCallback(async () => {
    for (;;) {
      const flush = latest.current;
      const snapshot = await flush();
      if (flush === latest.current) return snapshot;
    }
  }, []);
}
