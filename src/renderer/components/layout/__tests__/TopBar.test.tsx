import { readFileSync } from 'node:fs';
import path from 'node:path';

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { DEFAULT_HIDE_ELEMENTS } from '../../../../shared/constants';
import type { AppSettings, KeyboardProfile } from '../../../../shared/types';
import i18n from '../../../i18n';
import { TopBar } from '../TopBar';

const dispatchMock = jest.fn();
let mockIsDragDropMode = false;

const settings: AppSettings = {
  hotkey: { modifiers: ['Alt'], key: '`' },
  menuRevealKey: 'Alt',
  activeTabOnShow: 'lastUsed',
  activeProfilePath: 'C:\\Users\\hcy\\.config\\MaxLaunchpad\\keyboard.yaml',
  lockWindowCenter: true,
  launchOnStartup: true,
  startInTray: false,
  theme: 'dark',
  language: 'zh-CN',
  customStyle: 'modern',
  windowSizeRatio: { width: 1000 / 1920, height: 600 / 1080 },
  hideElements: { ...DEFAULT_HIDE_ELEMENTS },
};

const profile: KeyboardProfile = {
  tabs: [],
  keys: [],
};

jest.mock('../../../state/store', () => ({
  useAppState: () => ({
    settings,
    profile,
    ui: {
      activeTabId: '1',
      searchQuery: '',
      isDragDropMode: mockIsDragDropMode,
      isMenuRevealKeyPressed: false,
      isConfigDirty: false,
      configRevision: 0,
      isLoading: false,
      error: null,
      modal: { type: 'none' },
      clipboardKey: null,
    },
  }),
  useDispatch: () => dispatchMock,
}));

jest.mock('../../../hooks/useClickOutside', () => ({
  useClickOutside: jest.fn(),
}));

jest.mock('../../../hooks/useCloseOnWindowHide', () => ({
  useCloseOnWindowHide: jest.fn(),
}));

jest.mock('../SearchBox', () => ({
  SearchBox: () => <div data-testid="search-box" />,
}));

describe('TopBar window controls', () => {
  const flushCurrentConfig = jest.fn();
  const minimizeWindow = jest.fn();
  const hideWindow = jest.fn();
  const setDragDropMode = jest.fn();
  const setLockWindowCenter = jest.fn();

  beforeEach(() => {
    flushCurrentConfig.mockReset().mockResolvedValue({ settings, profile });
    mockIsDragDropMode = false;
    settings.hideElements = { ...DEFAULT_HIDE_ELEMENTS };
    settings.menuRevealKey = 'Alt';
    settings.lockWindowCenter = true;
    settings.language = 'zh-CN';
    void i18n.changeLanguage('zh-CN');
    minimizeWindow.mockClear();
    hideWindow.mockClear();
    setDragDropMode.mockClear();
    setLockWindowCenter.mockClear();
    dispatchMock.mockClear();
    window.electronAPI = {
      ...window.electronAPI,
      minimizeWindow,
      hideWindow,
      setDragDropMode,
      setLockWindowCenter,
    };
  });

  it('renders custom minimize and close controls for the frameless titlebar', () => {
    render(<TopBar flushCurrentConfig={flushCurrentConfig} />);

    expect(screen.getByRole('button', { name: '最小化窗口' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '关闭窗口' })).toBeInTheDocument();
  });

  it('routes custom window controls through Electron IPC', () => {
    render(<TopBar flushCurrentConfig={flushCurrentConfig} />);

    fireEvent.click(screen.getByRole('button', { name: '最小化窗口' }));
    fireEvent.click(screen.getByRole('button', { name: '关闭窗口' }));

    expect(minimizeWindow).toHaveBeenCalledTimes(1);
    expect(hideWindow).toHaveBeenCalledTimes(1);
  });

  it('waits for the shared flush before opening the save dialog', async () => {
    let finish!: () => void;
    flushCurrentConfig.mockImplementationOnce(
      () => new Promise<void>((resolve) => (finish = resolve)),
    );
    const saveSettings = jest.fn().mockResolvedValue(undefined);
    const saveProfile = jest.fn().mockResolvedValue(undefined);
    const saveAsDialog = jest.fn().mockResolvedValue({ canceled: true });
    window.electronAPI = {
      ...window.electronAPI,
      minimizeWindow,
      hideWindow,
      saveSettings,
      saveProfile,
      saveAsDialog,
    };

    render(<TopBar flushCurrentConfig={flushCurrentConfig} />);

    fireEvent.click(screen.getByText('文件'));
    fireEvent.click(screen.getByText('另存为...'));

    expect(flushCurrentConfig).toHaveBeenCalledTimes(1);
    expect(saveAsDialog).not.toHaveBeenCalled();
    finish();
    await waitFor(() => expect(saveAsDialog).toHaveBeenCalledTimes(1));
    expect(saveSettings).not.toHaveBeenCalled();
    expect(saveProfile).not.toHaveBeenCalled();
  });

  it('does not switch profiles if pending changes could not be written', async () => {
    flushCurrentConfig.mockRejectedValueOnce(new Error('Disk full'));
    const openProfileDialog = jest.fn();
    window.electronAPI = { ...window.electronAPI, openProfileDialog };
    render(<TopBar flushCurrentConfig={flushCurrentConfig} />);
    fireEvent.click(screen.getByText('文件'));
    fireEvent.click(screen.getByText(i18n.t('menu.open')));
    await waitFor(() =>
      expect(dispatchMock).toHaveBeenCalledWith({
        type: 'SET_ERROR',
        error: i18n.t('errors.failedToOpenProfile'),
      }),
    );
    expect(openProfileDialog).not.toHaveBeenCalled();
  });

  it('ignores overlapping file commands and accepts the next one after cancellation', async () => {
    let cancel!: () => void;
    const saveAsDialog = jest.fn(
      () =>
        new Promise<{ canceled: boolean }>((resolve) => {
          cancel = () => resolve({ canceled: true });
        }),
    );
    const openProfileDialog = jest.fn().mockResolvedValue({ canceled: true });
    window.electronAPI = { ...window.electronAPI, saveAsDialog, openProfileDialog };
    render(<TopBar flushCurrentConfig={flushCurrentConfig} />);
    const clickFile = (action: 'saveAs' | 'open' | 'new') => {
      fireEvent.click(screen.getByText(i18n.t('menu.file')));
      fireEvent.click(screen.getByText(i18n.t(`menu.${action}`)));
    };

    clickFile('saveAs');
    await waitFor(() => expect(saveAsDialog).toHaveBeenCalledTimes(1));
    clickFile('open');
    clickFile('new');
    await act(async () => cancel());
    expect(openProfileDialog).not.toHaveBeenCalled();
    expect(saveAsDialog).toHaveBeenCalledTimes(1);
    expect(flushCurrentConfig).toHaveBeenCalledTimes(1);
    clickFile('open');
    await waitFor(() => expect(openProfileDialog).toHaveBeenCalledTimes(1));
  });

  it('keeps the old path when creating the new file fails and releases the operation for a retry', async () => {
    const filePath = 'new.yaml';
    const newSettings = { ...settings, activeProfilePath: filePath };
    const created = { tabs: [{ id: '1', label: '' }], keys: [] };
    const saveProfile = jest
      .fn()
      .mockRejectedValueOnce(new Error('Disk full'))
      .mockResolvedValue(undefined);
    const saveSettings = jest.fn().mockResolvedValue(undefined);
    window.electronAPI = {
      ...window.electronAPI,
      saveAsDialog: jest.fn().mockResolvedValue({ canceled: false, filePath }),
      saveSettings,
      saveProfile,
      loadConfig: jest.fn().mockResolvedValue({ settings: newSettings, profile: created }),
    };
    render(<TopBar flushCurrentConfig={flushCurrentConfig} />);
    const create = () => {
      fireEvent.click(screen.getByText(i18n.t('menu.file')));
      fireEvent.click(screen.getByText(i18n.t('menu.new')));
    };
    create();
    await waitFor(() =>
      expect(dispatchMock).toHaveBeenCalledWith({
        type: 'SET_ERROR',
        error: i18n.t('errors.failedToCreateNewProfile'),
      }),
    );
    expect(saveSettings).not.toHaveBeenCalled();
    expect(window.electronAPI.loadConfig).not.toHaveBeenCalled();
    create();
    await waitFor(() =>
      expect(dispatchMock).toHaveBeenCalledWith({
        type: 'PROFILE_OPENED',
        source: { settings, profile },
        conflictError: i18n.t('errors.failedToCreateNewProfile'),
        settings: newSettings,
        profile: created,
      }),
    );
    expect(saveProfile).toHaveBeenCalledTimes(2);
    expect(saveProfile).toHaveBeenLastCalledWith({ tabs: [], keys: [] }, filePath);
    expect(saveSettings).toHaveBeenCalledTimes(1);
    expect(saveProfile.mock.invocationCallOrder[1]).toBeLessThan(
      saveSettings.mock.invocationCallOrder[0],
    );
  });

  it('uses edits made while choosing a Save As destination for the new file and UI', async () => {
    const latest = {
      settings: { ...settings, theme: 'light' },
      profile: { tabs: [{ id: '1', label: 'Latest' }], keys: [] },
    };
    const saveProfile = jest.fn().mockResolvedValue(undefined);
    const saveSettings = jest.fn().mockResolvedValue(undefined);
    const filePath = 'copy.yaml';
    window.electronAPI = {
      ...window.electronAPI,
      saveProfile,
      saveSettings,
      saveAsDialog: jest.fn().mockImplementation(async () => {
        flushCurrentConfig.mockResolvedValue(latest);
        return { canceled: false, filePath };
      }),
    };
    render(<TopBar flushCurrentConfig={flushCurrentConfig} />);
    fireEvent.click(screen.getByText('文件'));
    fireEvent.click(screen.getByText(i18n.t('menu.saveAs')));
    const nextSettings = { ...latest.settings, activeProfilePath: filePath };
    await waitFor(() =>
      expect(dispatchMock).toHaveBeenCalledWith({
        type: 'PROFILE_SAVED_AS',
        settings: latest.settings,
        profile: latest.profile,
        filePath,
      }),
    );
    expect(saveProfile).toHaveBeenCalledWith(latest.profile, filePath);
    expect(saveSettings).toHaveBeenCalledWith(nextSettings);
  });

  it('opens the selected profile without ever writing to it', async () => {
    const filePath = 'opened.yaml';
    const opened = { settings: { ...settings, activeProfilePath: filePath }, profile };
    const saveSettings = jest.fn().mockResolvedValue(undefined);
    const saveProfile = jest.fn();
    window.electronAPI = {
      ...window.electronAPI,
      saveSettings,
      saveProfile,
      openProfileDialog: jest.fn().mockResolvedValue({ canceled: false, filePath }),
      loadConfig: jest.fn().mockResolvedValue(opened),
    };
    render(<TopBar flushCurrentConfig={flushCurrentConfig} />);
    fireEvent.click(screen.getByText(i18n.t('menu.file')));
    fireEvent.click(screen.getByText(i18n.t('menu.open')));
    await waitFor(() =>
      expect(dispatchMock).toHaveBeenCalledWith({
        type: 'PROFILE_OPENED',
        source: { settings, profile },
        conflictError: i18n.t('errors.failedToOpenProfile'),
        ...opened,
      }),
    );
    expect(saveSettings).toHaveBeenCalledWith(opened.settings);
    expect(saveProfile).not.toHaveBeenCalled();
  });

  it.each(['open', 'new'] as const)(
    'flushes late source edits and reapplies the latest settings before completing %s',
    async (command) => {
      const filePath = 'other.yaml';
      const late = {
        settings: { ...settings, theme: 'light' as const },
        profile: { tabs: [{ id: '1', label: 'Edited while loading' }], keys: [] },
      };
      const target = command === 'new' ? profile : { tabs: [{ id: '1', label: 'B' }], keys: [] };
      const saveSettings = jest.fn().mockResolvedValue(undefined);
      const saveProfile = jest.fn().mockResolvedValue(undefined);
      const select = jest.fn().mockResolvedValue({ canceled: false, filePath });
      const loadConfig = jest.fn().mockImplementation(async () => {
        flushCurrentConfig.mockResolvedValue(late);
        return { settings: saveSettings.mock.lastCall![0], profile: target };
      });
      window.electronAPI = {
        ...window.electronAPI,
        openProfileDialog: select,
        saveAsDialog: select,
        saveSettings,
        saveProfile,
        loadConfig,
      };
      render(<TopBar flushCurrentConfig={flushCurrentConfig} />);
      fireEvent.click(screen.getByText(i18n.t('menu.file')));
      fireEvent.click(screen.getByText(i18n.t(`menu.${command}`)));

      const expected = { ...late.settings, activeProfilePath: filePath };
      await waitFor(() =>
        expect(dispatchMock).toHaveBeenCalledWith({
          type: 'PROFILE_OPENED',
          source: late,
          conflictError: expect.any(String),
          settings: expected,
          profile: target,
        }),
      );
      expect(saveProfile).toHaveBeenCalledTimes(command === 'new' ? 1 : 0);
      expect(saveSettings).toHaveBeenLastCalledWith(expected);
    },
  );

  it('does not replace an edit made while reloading the same file with its stale disk snapshot', async () => {
    const updated = { tabs: [{ id: '1', label: 'Updated' }], keys: [] };
    const loadConfig = jest.fn().mockImplementationOnce(async () => {
      flushCurrentConfig.mockResolvedValue({ settings, profile: updated });
      return { settings, profile };
    });
    loadConfig.mockResolvedValue({ settings, profile: updated });
    window.electronAPI = {
      ...window.electronAPI,
      openProfileDialog: jest.fn().mockResolvedValue({
        canceled: false,
        filePath: settings.activeProfilePath,
      }),
      saveSettings: jest.fn().mockResolvedValue(undefined),
      loadConfig,
    };
    render(<TopBar flushCurrentConfig={flushCurrentConfig} />);
    fireEvent.click(screen.getByText(i18n.t('menu.file')));
    fireEvent.click(screen.getByText(i18n.t('menu.open')));
    await waitFor(() =>
      expect(dispatchMock).toHaveBeenCalledWith({
        type: 'PROFILE_OPENED',
        source: { settings, profile: updated },
        conflictError: i18n.t('errors.failedToOpenProfile'),
        settings,
        profile: updated,
      }),
    );
  });

  it('restores the source path without rewriting its profile when loading the destination fails', async () => {
    window.electronAPI = {
      ...window.electronAPI,
      openProfileDialog: jest.fn().mockResolvedValue({ canceled: false, filePath: 'other.yaml' }),
      saveSettings: jest.fn().mockResolvedValue(undefined),
      loadConfig: jest.fn().mockRejectedValue(new Error('IPC load failed')),
    };
    render(<TopBar flushCurrentConfig={flushCurrentConfig} />);
    fireEvent.click(screen.getByText(i18n.t('menu.file')));
    fireEvent.click(screen.getByText(i18n.t('menu.open')));
    await waitFor(() =>
      expect(dispatchMock).toHaveBeenCalledWith({
        type: 'SET_CONFIG_DIRTY',
        dirty: true,
        file: 'settings',
      }),
    );
    expect(dispatchMock).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'PROFILE_OPENED' }),
    );
  });

  it('waits for unsaved edits before exiting and keeps the app open if that flush fails', async () => {
    const exitApp = jest.fn().mockResolvedValue(undefined);
    window.electronAPI = { ...window.electronAPI, exitApp };
    flushCurrentConfig.mockRejectedValueOnce(new Error('Disk full'));
    render(<TopBar flushCurrentConfig={flushCurrentConfig} />);
    const exit = () => {
      fireEvent.click(screen.getByText(i18n.t('menu.file')));
      fireEvent.click(screen.getByText(i18n.t('menu.exit')));
    };
    exit();
    await waitFor(() =>
      expect(dispatchMock).toHaveBeenCalledWith({
        type: 'SET_ERROR',
        error: i18n.t('errors.failedToSaveConfiguration'),
      }),
    );
    expect(exitApp).not.toHaveBeenCalled();
    let finish!: () => void;
    flushCurrentConfig.mockReturnValueOnce(new Promise<void>((resolve) => (finish = resolve)));
    exit();
    expect(exitApp).not.toHaveBeenCalled();
    await act(async () => finish());
    expect(exitApp).toHaveBeenCalledTimes(1);
  });

  it('enables drag-drop with one command even when center lock was active', () => {
    settings.lockWindowCenter = true;

    render(<TopBar flushCurrentConfig={flushCurrentConfig} />);

    fireEvent.click(screen.getByText('视图'));
    fireEvent.click(screen.getByText('拖放模式'));

    expect(dispatchMock).toHaveBeenCalledWith({ type: 'SET_DRAG_DROP_MODE', enabled: true });
    expect(setLockWindowCenter).not.toHaveBeenCalled();
    expect(setDragDropMode).toHaveBeenCalledTimes(1);
    expect(setDragDropMode).toHaveBeenCalledWith(true);
  });

  it('enables center lock with one command even when drag-drop was active', () => {
    settings.lockWindowCenter = false;
    mockIsDragDropMode = true;

    render(<TopBar flushCurrentConfig={flushCurrentConfig} />);

    fireEvent.click(screen.getByText('视图'));
    fireEvent.click(screen.getByText('锁定窗口居中'));

    expect(dispatchMock).toHaveBeenCalledTimes(1);
    expect(dispatchMock).toHaveBeenCalledWith({
      type: 'UPDATE_SETTINGS',
      settings: { lockWindowCenter: true },
    });
    expect(setDragDropMode).not.toHaveBeenCalled();
    expect(setLockWindowCenter).toHaveBeenCalledTimes(1);
    expect(setLockWindowCenter).toHaveBeenCalledWith(true);
  });

  it('pins custom window controls to the visible right edge of the titlebar', () => {
    const css = readFileSync(
      path.join(process.cwd(), 'src', 'renderer', 'styles', 'global.css'),
      'utf8',
    ).replace(/\r\n/g, '\n');

    expect(css).toContain(`.main-menu {
  position: relative;`);
    expect(css).toContain('padding-right: 100px;');
    expect(css).toContain(`.window-controls {
  position: absolute;`);
    expect(css).toContain('z-index: 1;');
    expect(css).toContain('right: 10px;');
  });

  it('keeps hidden-menu animation from wrapping menu labels vertically', () => {
    const css = readFileSync(
      path.join(process.cwd(), 'src', 'renderer', 'styles', 'global.css'),
      'utf8',
    ).replace(/\r\n/g, '\n');

    expect(css).toContain(`.topbar-menu-items.menu-items-hidden {
  max-width: 0;
  overflow: hidden;`);
    expect(css).toContain(`.menu-item {
  flex: 0 0 auto;`);
    expect(css).toContain('white-space: nowrap;');
  });

  it('keeps search and window controls visible when only menu items are hidden', () => {
    settings.hideElements = { ...DEFAULT_HIDE_ELEMENTS, menu: true };

    const { container } = render(<TopBar flushCurrentConfig={flushCurrentConfig} />);

    expect(container.querySelector('.topbar-menu-items.menu-items-hidden')).toBeInTheDocument();
    expect(screen.getByTestId('search-box')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '最小化窗口' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '关闭窗口' })).toBeInTheDocument();
  });

  it('labels the hidden menu reveal key from settings', () => {
    settings.menuRevealKey = 'Win';

    render(<TopBar flushCurrentConfig={flushCurrentConfig} />);

    fireEvent.click(screen.getByText('视图'));
    fireEvent.mouseEnter(screen.getByText('隐藏元素'));

    expect(screen.getByText('菜单栏（按 Win 临时显示）')).toBeInTheDocument();
  });
});
