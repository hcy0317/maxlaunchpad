import { app, BrowserWindow, dialog, Menu } from 'electron';

import { configureAutoLaunch, configureProcessPriority } from './autoLaunch';
import { loadSettings } from './configStore';
import { registerGlobalHotkey, unregisterGlobalHotkeys } from './hotkey';
import { initIconService } from './iconService';
import { registerIpcHandlers } from './ipcHandlers';
import { prewarmWindowsElevationCheck } from './launcher/winElevation';
import log from './logger';
import { IS_MAC } from './platform';
import { createTray, destroyTray } from './tray';
import { createMainWindow, getMainWindow, showMainWindow } from './window';

// eslint-disable-next-line @typescript-eslint/no-require-imports
if (require('electron-squirrel-startup')) {
  app.quit();
}

function initializeApp(): void {
  configureProcessPriority();
  if (process.platform === 'win32') {
    // Keep hidden tray renderer/GPU out of Windows Efficiency Mode (EcoQoS) so hotkey show stays snappy.
    app.commandLine.appendSwitch('disable-renderer-backgrounding');
    app.commandLine.appendSwitch('disable-background-timer-throttling');
  }

  if (!app.requestSingleInstanceLock()) {
    log.info('Another instance is running, quitting...');
    app.quit();
    return;
  }

  app.on('second-instance', () => {
    const win = getMainWindow();
    if (win) {
      if (!win.isVisible()) {
        showMainWindow();
      } else {
        win.focus();
      }
    }
  });

  // Electron's type definitions override NodeJS.Process and only expose "loaded" event
  // Use type assertion to access standard Node.js process events
  const nodeProcess = process as unknown as NodeJS.EventEmitter;

  nodeProcess.on('uncaughtException', (error: Error) => {
    log.error('Uncaught exception:', error);
    dialog.showErrorBox('Uncaught Exception', error.stack || error.message);
  });

  nodeProcess.on('unhandledRejection', (reason: unknown) => {
    log.error('Unhandled rejection:', reason);
    dialog.showErrorBox(
      'Unhandled Rejection',
      reason instanceof Error ? reason.stack || reason.message : String(reason),
    );
  });

  app.whenReady().then(async () => {
    try {
      log.info('App ready');
      prewarmWindowsElevationCheck();

      Menu.setApplicationMenu(null);

      const settings = loadSettings();

      registerIpcHandlers();
      // Consume and migrate this snapshot before yielding to asynchronous OS
      // work. The hidden renderer can load while login settings are checked.
      createMainWindow(settings);

      await configureAutoLaunch(settings.launchOnStartup);

      registerGlobalHotkey(settings.hotkey);

      createTray(settings.language);

      if (!settings.startInTray) {
        showMainWindow();
      }

      initIconService();

      // Open DevTools in development (disabled by default)
      // if (process.env.NODE_ENV === 'development' || !app.isPackaged) {
      //   win.webContents.openDevTools();
      // }
    } catch (error) {
      log.error('Failed to initialize app', error);
      dialog.showErrorBox(
        'Initialization Error',
        error instanceof Error ? error.stack || error.message : String(error),
      );
      app.quit();
    }
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    } else {
      showMainWindow();
    }
  });

  app.on('window-all-closed', () => {
    if (!IS_MAC) {
      app.quit();
    }
  });

  app.on('will-quit', () => {
    unregisterGlobalHotkeys();
    destroyTray();
    log.info('App quitting');
  });
}

initializeApp();
