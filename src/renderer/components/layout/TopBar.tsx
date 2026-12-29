import type { ReactElement } from 'react';
import { memo, useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { APP_NAME, DOCUMENTATION_URL } from '../../../shared/constants';
import type { AppSettings, HideElements } from '../../../shared/types';
import { useClickOutside } from '../../hooks/useClickOutside';
import { useCloseOnWindowHide } from '../../hooks/useCloseOnWindowHide';
import type { FlushCurrentConfig } from '../../hooks/useConfigSync';
import { type FileCommand, useFileCommands } from '../../hooks/useFileCommands';
import { IS_MAC, IS_WINDOWS } from '../../platform';
import { useAppState, useDispatch } from '../../state/store';
import { BrandMark, CheckIcon, ChevronRightIcon, CloseIcon, MinimizeIcon } from '../common/Icons';
import { SearchBox } from './SearchBox';

type MenuId = 'file' | 'view' | 'tools' | 'settings' | 'help' | null;

interface TopBarProps {
  flushCurrentConfig: FlushCurrentConfig;
}

export function TopBar({ flushCurrentConfig }: TopBarProps): ReactElement {
  const state = useAppState();
  return (
    <MenuBar
      settings={state.settings!}
      isDragDropMode={state.ui.isDragDropMode}
      isMenuRevealKeyPressed={state.ui.isMenuRevealKeyPressed}
      flushCurrentConfig={flushCurrentConfig}
    />
  );
}

interface MenuBarProps extends TopBarProps {
  settings: AppSettings;
  isDragDropMode: boolean;
  isMenuRevealKeyPressed: boolean;
}

const MenuBar = memo(function MenuBar({
  settings,
  isDragDropMode,
  isMenuRevealKeyPressed,
  flushCurrentConfig,
}: MenuBarProps) {
  const { t } = useTranslation();
  const dispatch = useDispatch();
  const [openMenu, setOpenMenu] = useState<MenuId>(null);
  const [hideSubmenuOpen, setHideSubmenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const runFileCommand = useFileCommands(flushCurrentConfig);

  const hideElements = settings.hideElements;

  // Determine if menu items should be visible
  const isMenuHidden = hideElements.menu;
  const shouldShowMenuItems = !isMenuHidden || isMenuRevealKeyPressed || openMenu !== null;

  const closeMenu = useCallback(() => {
    setOpenMenu(null);
    setHideSubmenuOpen(false);
  }, []);
  useClickOutside(menuRef, closeMenu);
  useCloseOnWindowHide(closeMenu);

  const handleMenuClick = (menuId: MenuId) => {
    setOpenMenu(openMenu === menuId ? null : menuId);
  };

  const handleMenuHover = (menuId: MenuId) => {
    if (openMenu !== null) {
      setOpenMenu(menuId);
    }
  };

  const handleFileCommand = (command: FileCommand) => {
    closeMenu();
    void runFileCommand(command);
  };

  const handleMinimizeWindow = () => {
    closeMenu();
    void window.electronAPI.minimizeWindow();
  };

  const handleCloseWindow = () => {
    closeMenu();
    void window.electronAPI.hideWindow();
  };

  const handleToggleDragDrop = () => {
    closeMenu();
    const enabled = !isDragDropMode;
    // The reducer and native window each enforce the two modes' mutual exclusion.
    dispatch({ type: 'SET_DRAG_DROP_MODE', enabled });
    void window.electronAPI.setDragDropMode(enabled);
  };

  const handleToggleLockCenter = () => {
    closeMenu();
    const enabled = !settings.lockWindowCenter;
    dispatch({
      type: 'UPDATE_SETTINGS',
      settings: { lockWindowCenter: enabled },
    });
    void window.electronAPI.setLockWindowCenter(enabled);
  };

  const handleOpenUserApplicationsFolder = () => {
    closeMenu();
    if (IS_MAC) {
      void window.electronAPI.openPath('~/Applications');
    } else if (IS_WINDOWS) {
      void window.electronAPI.openPath('shell:programs');
    } else {
      void window.electronAPI.openPath('~/.local/share/applications');
    }
  };

  const handleOpenSystemApplicationsFolder = () => {
    closeMenu();
    if (IS_MAC) {
      void window.electronAPI.openPath('/Applications');
    } else if (IS_WINDOWS) {
      void window.electronAPI.openPath('shell:common programs');
    } else {
      void window.electronAPI.openPath('/usr/share/applications');
    }
  };

  const handleOpenMyConfigFolders = () => {
    closeMenu();
    // Open the config directory and the active profile in directory
    void window.electronAPI.openPath('myapp:configdir');
    if (settings.activeProfilePath) {
      void window.electronAPI.openPath(settings.activeProfilePath, {
        showInFolder: true,
      });
    }
  };

  const handleHotkey = () => {
    closeMenu();
    dispatch({ type: 'OPEN_HOTKEY_SETTINGS_MODAL' });
  };

  const handleOptions = () => {
    closeMenu();
    dispatch({ type: 'OPEN_OPTIONS_MODAL' });
  };

  const handleDocumentation = () => {
    closeMenu();
    void window.electronAPI.launchProgram({
      tabId: '',
      id: '',
      label: '',
      filePath: DOCUMENTATION_URL,
    });
  };

  const handleAbout = () => {
    closeMenu();
    dispatch({ type: 'OPEN_ABOUT_MODAL' });
  };

  const handleToggleHideElement = (key: keyof HideElements) => {
    dispatch({
      type: 'UPDATE_SETTINGS',
      settings: {
        hideElements: {
          ...hideElements,
          [key]: !hideElements[key],
        },
      },
    });
  };

  return (
    <div className="main-menu" ref={menuRef}>
      <div className="app-brand">
        <BrandMark className="app-brand-mark" size={18} />
        <div className="app-title" title={APP_NAME}>
          {APP_NAME}
        </div>
      </div>
      <div
        className={`topbar-menu-items${shouldShowMenuItems ? '' : ' menu-items-hidden'}`}
        aria-hidden={!shouldShowMenuItems}
      >
        {/* File menu */}
        <div
          className={`menu-item${openMenu === 'file' ? ' is-open' : ''}`}
          onClick={() => handleMenuClick('file')}
          onMouseEnter={() => handleMenuHover('file')}
        >
          {t('menu.file')}
          {openMenu === 'file' && (
            <div className="dropdown-menu">
              <div className="dropdown-item" onClick={() => handleFileCommand('new')}>
                {t('menu.new')}
              </div>
              <div className="dropdown-item" onClick={() => handleFileCommand('open')}>
                {t('menu.open')}
              </div>
              <div className="dropdown-item" onClick={() => handleFileCommand('saveAs')}>
                {t('menu.saveAs')}
              </div>
              <div className="context-menu-separator" />
              <div className="dropdown-item" onClick={() => handleFileCommand('exit')}>
                {t('menu.exit')}
              </div>
            </div>
          )}
        </div>

        {/* View menu */}
        <div
          className={`menu-item${openMenu === 'view' ? ' is-open' : ''}${isDragDropMode ? ' has-active-mode' : ''}`}
          onClick={() => handleMenuClick('view')}
          onMouseEnter={() => handleMenuHover('view')}
        >
          {t('menu.view')}
          {openMenu === 'view' && (
            <div className="dropdown-menu">
              <div
                className="dropdown-item"
                onClick={handleToggleDragDrop}
                title={t('menu.dragDropModeTooltip')}
              >
                <span className="menu-check">
                  {isDragDropMode ? <CheckIcon size={13} /> : null}
                </span>
                {t('menu.dragDropMode')}
              </div>
              <div
                className="dropdown-item"
                onClick={handleToggleLockCenter}
                title={t('menu.centerWindowTooltip')}
              >
                <span className="menu-check">
                  {settings.lockWindowCenter ? <CheckIcon size={13} /> : null}
                </span>
                {t('menu.centerWindow')}
              </div>
              <div className="context-menu-separator" />
              {/* Hide Elements submenu */}
              <div
                className="dropdown-item dropdown-submenu"
                onMouseEnter={() => setHideSubmenuOpen(true)}
                onMouseLeave={() => setHideSubmenuOpen(false)}
              >
                <span className="menu-check"></span>
                {t('menu.hideElements')}
                <span className="submenu-arrow">
                  <ChevronRightIcon size={12} />
                </span>
                {hideSubmenuOpen && (
                  <div className="dropdown-menu submenu">
                    <div
                      className="dropdown-item"
                      onClick={() => handleToggleHideElement('menu')}
                      title={t('menu.hideMenuBarTooltip', { key: settings.menuRevealKey })}
                    >
                      <span className="menu-check">
                        {hideElements.menu ? <CheckIcon size={13} /> : null}
                      </span>
                      {t('menu.hideMenuBar', { key: settings.menuRevealKey })}
                    </div>
                    <div
                      className="dropdown-item"
                      onClick={() => handleToggleHideElement('buttonIcons')}
                      title={t('menu.hideButtonIconsTooltip')}
                    >
                      <span className="menu-check">
                        {hideElements.buttonIcons ? <CheckIcon size={13} /> : null}
                      </span>
                      {t('menu.hideButtonIcons')}
                    </div>
                    <div
                      className="dropdown-item"
                      onClick={() => handleToggleHideElement('buttonText')}
                      title={t('menu.hideButtonTextTooltip')}
                    >
                      <span className="menu-check">
                        {hideElements.buttonText ? <CheckIcon size={13} /> : null}
                      </span>
                      {t('menu.hideButtonText')}
                    </div>
                    <div
                      className="dropdown-item"
                      onClick={() => handleToggleHideElement('emptyButtons')}
                      title={t('menu.hideEmptyButtonsTooltip')}
                    >
                      <span className="menu-check">
                        {hideElements.emptyButtons ? <CheckIcon size={13} /> : null}
                      </span>
                      {t('menu.hideEmptyButtons')}
                    </div>
                    <div className="context-menu-separator" />
                    <div
                      className="dropdown-item"
                      onClick={() => handleToggleHideElement('rowF')}
                      title={t('menu.hideFunctionKeysTooltip')}
                    >
                      <span className="menu-check">
                        {hideElements.rowF ? <CheckIcon size={13} /> : null}
                      </span>
                      {t('menu.hideFunctionKeys')}
                    </div>
                    <div
                      className="dropdown-item"
                      onClick={() => handleToggleHideElement('row1')}
                      title={t('menu.hideLetterKeysRow1Tooltip')}
                    >
                      <span className="menu-check">
                        {hideElements.row1 ? <CheckIcon size={13} /> : null}
                      </span>
                      {t('menu.hideLetterKeysRow1')}
                    </div>
                    <div
                      className="dropdown-item"
                      onClick={() => handleToggleHideElement('row2')}
                      title={t('menu.hideLetterKeysRow2Tooltip')}
                    >
                      <span className="menu-check">
                        {hideElements.row2 ? <CheckIcon size={13} /> : null}
                      </span>
                      {t('menu.hideLetterKeysRow2')}
                    </div>
                    <div
                      className="dropdown-item"
                      onClick={() => handleToggleHideElement('row3')}
                      title={t('menu.hideLetterKeysRow3Tooltip')}
                    >
                      <span className="menu-check">
                        {hideElements.row3 ? <CheckIcon size={13} /> : null}
                      </span>
                      {t('menu.hideLetterKeysRow3')}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Tools menu - platform-specific */}
        <div
          className={`menu-item${openMenu === 'tools' ? ' is-open' : ''}`}
          onClick={() => handleMenuClick('tools')}
          onMouseEnter={() => handleMenuHover('tools')}
        >
          {t('menu.tools')}
          {openMenu === 'tools' && (
            <div className="dropdown-menu">
              {(() => {
                const labels = IS_MAC
                  ? {
                      user: t('menu.openUserApps'),
                      system: t('menu.openSystemApps'),
                    }
                  : IS_WINDOWS
                    ? {
                        user: t('menu.openStartMenuUser'),
                        system: t('menu.openStartMenuAll'),
                      }
                    : {
                        user: t('menu.openUserAppsDir'),
                        system: t('menu.openSystemAppsDir'),
                      };
                return (
                  <>
                    <div className="dropdown-item" onClick={handleOpenUserApplicationsFolder}>
                      {labels.user}
                    </div>
                    <div className="dropdown-item" onClick={handleOpenSystemApplicationsFolder}>
                      {labels.system}
                    </div>
                  </>
                );
              })()}
              <div className="context-menu-separator" />
              <div className="dropdown-item" onClick={handleOpenMyConfigFolders}>
                {t('menu.openConfigFolders')}
              </div>
            </div>
          )}
        </div>

        {/* Settings menu */}
        <div
          className={`menu-item${openMenu === 'settings' ? ' is-open' : ''}`}
          onClick={() => handleMenuClick('settings')}
          onMouseEnter={() => handleMenuHover('settings')}
        >
          {t('menu.settings')}
          {openMenu === 'settings' && (
            <div className="dropdown-menu">
              <div className="dropdown-item" onClick={handleHotkey}>
                {t('menu.hotkeySettings')}
              </div>
              <div className="dropdown-item" onClick={handleOptions}>
                {t('menu.options')}
              </div>
            </div>
          )}
        </div>

        {/* Help menu */}
        <div
          className={`menu-item${openMenu === 'help' ? ' is-open' : ''}`}
          onClick={() => handleMenuClick('help')}
          onMouseEnter={() => handleMenuHover('help')}
        >
          {t('menu.help')}
          {openMenu === 'help' && (
            <div className="dropdown-menu">
              <div className="dropdown-item" onClick={handleDocumentation}>
                {t('menu.documentation')}
              </div>
              <div className="dropdown-item" onClick={handleAbout}>
                {t('menu.about')} {APP_NAME}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Search box */}
      <SearchBox />
      <div className="window-controls" aria-label={APP_NAME}>
        <button
          type="button"
          className="window-control minimize"
          aria-label={t('menu.minimizeWindow')}
          title={t('menu.minimizeWindow')}
          onClick={handleMinimizeWindow}
        >
          <MinimizeIcon size={13} />
        </button>
        <button
          type="button"
          className="window-control close"
          aria-label={t('menu.closeWindow')}
          title={t('menu.closeWindow')}
          onClick={handleCloseWindow}
        >
          <CloseIcon size={13} />
        </button>
      </div>
    </div>
  );
});
