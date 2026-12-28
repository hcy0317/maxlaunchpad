import { useRef } from 'react';

import i18n from '../i18n';
import { useDispatch } from '../state/store';
import type { FlushCurrentConfig } from './useConfigSync';

const errors = {
  new: 'errors.failedToCreateNewProfile',
  open: 'errors.failedToOpenProfile',
  saveAs: 'errors.failedToSaveProfileAs',
  exit: 'errors.failedToSaveConfiguration',
} as const;

export type FileCommand = keyof typeof errors;

export function useFileCommands(flush: FlushCurrentConfig) {
  const dispatch = useDispatch();
  const busy = useRef(false);

  return async (command: FileCommand) => {
    // Dialogs and file operations can outlive the render that opened the menu.
    if (busy.current) return;
    busy.current = true;
    let switchedOnDisk = false;
    try {
      await flush();
      const api = window.electronAPI;
      if (command === 'exit') {
        await api.exitApp();
        return;
      }

      const { canceled, filePath } =
        command === 'open' ? await api.openProfileDialog() : await api.saveAsDialog();
      if (canceled || !filePath) return;

      let source = await flush();
      if (!source) return;
      if (command === 'saveAs') {
        await api.saveProfile(source.profile, filePath);
        await api.saveSettings({ ...source.settings, activeProfilePath: filePath });
        dispatch({ type: 'PROFILE_SAVED_AS', ...source, filePath });
        return;
      }

      // Create once, before publishing the path. Retrying a read must never
      // truncate a file that has already been created.
      if (command === 'new') await api.saveProfile({ tabs: [], keys: [] }, filePath);
      for (;;) {
        await api.saveSettings({ ...source.settings, activeProfilePath: filePath });
        switchedOnDisk = source.settings.activeProfilePath !== filePath;
        const next = await api.loadConfig();
        // While IPC was pending, edits still belonged to the source profile.
        // Flushing a settings edit also restores its old path, so reapply the
        // selection with the latest settings before committing the switch.
        const latest = await flush();
        if (!latest) return;
        if (latest.settings !== source.settings) {
          source = latest;
          continue;
        }
        if (next.settings.activeProfilePath !== filePath) throw new Error('Profile path changed');
        const sameFileEdited = !switchedOnDisk && latest.profile !== source.profile;
        dispatch({
          type: 'PROFILE_OPENED',
          source: latest,
          conflictError: i18n.t(errors[command]),
          settings: next.settings,
          profile: sameFileEdited ? latest.profile : next.profile,
        });
        return;
      }
    } catch {
      if (switchedOnDisk) {
        // Roll back using the current settings in the ordered writer, never
        // overwrite newer edits with the snapshot captured by this command.
        dispatch({ type: 'SET_CONFIG_DIRTY', dirty: true, file: 'settings' });
      }
      dispatch({ type: 'SET_ERROR', error: i18n.t(errors[command]) });
    } finally {
      busy.current = false;
    }
  };
}
