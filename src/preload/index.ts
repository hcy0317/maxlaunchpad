import { contextBridge, ipcRenderer } from 'electron';

import { IPC_CHANNELS } from '../shared/ipcChannels';
import type { AppSettings, InstalledApp, KeyboardProfile, KeyConfig } from '../shared/types';

const api = {
  // Config operations
  loadConfig: () =>
    ipcRenderer.invoke(IPC_CHANNELS.CONFIG_LOAD) as Promise<{
      settings: AppSettings;
      profile: KeyboardProfile;
    }>,
  saveSettings: (settings: AppSettings) =>
    ipcRenderer.invoke(IPC_CHANNELS.CONFIG_SAVE_SETTINGS, settings),
  saveProfile: (profile: KeyboardProfile, filePath?: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.CONFIG_SAVE_PROFILE, profile, filePath),
  openProfileDialog: (title?: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.CONFIG_OPEN_PROFILE_DIALOG, title) as Promise<{
      canceled: boolean;
      filePath?: string;
    }>,
  saveAsDialog: (title?: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.CONFIG_SAVE_AS_DIALOG, title) as Promise<{
      canceled: boolean;
      filePath?: string;
    }>,
  selectFile: (title?: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.DIALOG_SELECT_FILE, title) as Promise<{
      canceled: boolean;
      filePath?: string;
    }>,
  selectFolder: (title?: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.DIALOG_SELECT_FOLDER, title) as Promise<{
      canceled: boolean;
      filePath?: string;
    }>,

  // Launcher
  launchProgram: (key: KeyConfig) => ipcRenderer.invoke(IPC_CHANNELS.LAUNCHER_RUN, key),

  // Icons
  getIcon: (keyConfig: KeyConfig) =>
    ipcRenderer.invoke(IPC_CHANNELS.ICON_GET, keyConfig) as Promise<{ dataUrl: string | null }>,

  // Window controls
  setDragDropMode: (enabled: boolean) =>
    ipcRenderer.invoke(IPC_CHANNELS.WINDOW_SET_DRAG_DROP_MODE, enabled),
  setLockWindowCenter: (enabled: boolean) =>
    ipcRenderer.invoke(IPC_CHANNELS.WINDOW_SET_LOCK_WINDOW_CENTER, enabled),
  minimizeWindow: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_MINIMIZE),
  hideWindow: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_HIDE),
  resizeWindowByHeightDelta: (delta: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.WINDOW_RESIZE_BY_HEIGHT_DELTA, delta),
  setWindowAutoHideSuspended: (suspended: boolean) =>
    ipcRenderer.invoke(IPC_CHANNELS.WINDOW_SET_AUTO_HIDE_SUSPENDED, suspended),

  // Window events (main -> renderer)
  reportWindowShowTrace: (id: string, stage: 'rendererHandled' | 'doubleRaf') =>
    ipcRenderer.send(IPC_CHANNELS.WINDOW_SHOW_TRACE, id, stage),
  onWindowShown: (callback: (traceId?: string) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, traceId?: string) => {
      if (traceId) ipcRenderer.send(IPC_CHANNELS.WINDOW_SHOW_TRACE, traceId, 'preloadReceived');
      callback(traceId);
    };
    ipcRenderer.on(IPC_CHANNELS.WINDOW_SHOWN, listener);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.WINDOW_SHOWN, listener);
    };
  },
  onWindowHidden: (callback: () => void): (() => void) => {
    const listener = () => callback();
    ipcRenderer.on(IPC_CHANNELS.WINDOW_HIDDEN, listener);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.WINDOW_HIDDEN, listener);
    };
  },
  onWindowSizeRatioChanged: (
    callback: (widthRatio: number, heightRatio: number) => void,
  ): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, widthRatio: number, heightRatio: number) =>
      callback(widthRatio, heightRatio);
    ipcRenderer.on(IPC_CHANNELS.WINDOW_SIZE_RATIO_CHANGED, listener);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.WINDOW_SIZE_RATIO_CHANGED, listener);
    };
  },

  // Tools
  openPath: (path: string, options?: { showInFolder?: boolean }) =>
    ipcRenderer.invoke(IPC_CHANNELS.TOOLS_OPEN_PATH, path, options),

  // App info
  getAppInfo: () =>
    ipcRenderer.invoke(IPC_CHANNELS.APP_GET_INFO) as Promise<{
      name: string;
      version: string;
      gitCommitId: string;
    }>,

  // Exit application
  exitApp: () => ipcRenderer.invoke(IPC_CHANNELS.APP_EXIT),

  // Custom styles
  listStyles: () => ipcRenderer.invoke(IPC_CHANNELS.STYLES_LIST) as Promise<{ styles: string[] }>,
  loadStyleContent: (styleName: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.STYLES_LOAD, styleName) as Promise<{ content: string | null }>,

  // System fonts
  listSystemFonts: () =>
    ipcRenderer.invoke(IPC_CHANNELS.FONTS_LIST) as Promise<{ fonts: string[] }>,

  // Dialog (also logs errors)
  showErrorDialog: (title: string, content: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.DIALOG_SHOW_ERROR, title, content),

  // Shortcut parsing (Windows .lnk)
  parseShortcut: (filePath: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.SHORTCUT_PARSE, filePath) as Promise<{
      filePath: string;
      arguments?: string;
      workingDirectory?: string;
      description?: string;
    } | null>,

  // Installed apps list
  listInstalledApps: () =>
    ipcRenderer.invoke(IPC_CHANNELS.APPS_LIST) as Promise<{
      apps: InstalledApp[];
    }>,
};

export type ElectronAPI = typeof api;

declare global {
  interface Window {
    electronAPI: ElectronAPI;
  }
}

contextBridge.exposeInMainWorld('electronAPI', api);
