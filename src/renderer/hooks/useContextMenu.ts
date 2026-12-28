import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { KeyConfig } from '../../shared/types';
import type { ContextMenuItem } from '../components/common/ContextMenu';
import { useAppState, useDispatch } from '../state/store';
import { useCloseOnWindowHide } from './useCloseOnWindowHide';

interface ContextMenuState {
  isOpen: boolean;
  position: { x: number; y: number };
  items: ContextMenuItem[];
}

type MenuTrigger = Pick<MouseEvent, 'clientX' | 'clientY' | 'preventDefault' | 'stopPropagation'>;

const closedMenu: ContextMenuState = { isOpen: false, position: { x: 0, y: 0 }, items: [] };

export function useContextMenu() {
  const { t } = useTranslation();
  const clipboardKey = useAppState().ui.clipboardKey;
  const dispatch = useDispatch();

  const [menuState, setMenuState] = useState(closedMenu);

  const closeMenu = useCallback(() => {
    setMenuState(closedMenu);
  }, []);

  useCloseOnWindowHide(closeMenu);

  const openKeyContextMenu = useCallback(
    (e: MenuTrigger, tabId: string, keyId: string, keyConfig: KeyConfig | undefined) => {
      e.preventDefault();
      e.stopPropagation();

      const hasConfig = !!keyConfig?.filePath;

      const items: ContextMenuItem[] = [
        {
          label: t('contextMenu.edit'),
          onClick: () => {
            const configToEdit: KeyConfig = keyConfig ?? {
              tabId,
              id: keyId,
              label: '',
              filePath: '',
            };
            dispatch({ type: 'OPEN_EDIT_KEY_MODAL', key: configToEdit });
          },
        },
        { label: '', onClick: () => {}, separator: true },
        {
          label: t('contextMenu.copy'),
          onClick: () => {
            if (keyConfig) {
              dispatch({ type: 'SET_CLIPBOARD', key: keyConfig });
            }
          },
          disabled: !hasConfig,
        },
        {
          label: t('contextMenu.cut'),
          onClick: () => {
            if (keyConfig) {
              dispatch({ type: 'SET_CLIPBOARD', key: keyConfig });
              dispatch({ type: 'DELETE_KEY', tabId, keyId });
            }
          },
          disabled: !hasConfig,
        },
        {
          label: t('contextMenu.paste'),
          onClick: () => {
            if (clipboardKey) {
              const pastedKey: KeyConfig = {
                ...clipboardKey,
                tabId,
                id: keyId,
              };
              dispatch({ type: 'UPDATE_KEY', key: pastedKey });
            }
          },
          disabled: !clipboardKey,
        },
        { label: '', onClick: () => {}, separator: true },
        {
          label: t('contextMenu.delete'),
          onClick: () => {
            dispatch({ type: 'DELETE_KEY', tabId, keyId });
          },
          disabled: !hasConfig,
        },
        { label: '', onClick: () => {}, separator: true },
        {
          label: t('contextMenu.openFileLocation'),
          onClick: () => {
            if (keyConfig?.filePath) {
              void window.electronAPI.openPath(keyConfig.filePath, { showInFolder: true });
            }
          },
          disabled: !hasConfig,
        },
      ];

      setMenuState({
        isOpen: true,
        position: { x: e.clientX, y: e.clientY },
        items,
      });
    },
    [clipboardKey, dispatch, t],
  );

  const openTabContextMenu = useCallback(
    (e: MenuTrigger, tabId: string) => {
      e.preventDefault();
      e.stopPropagation();

      const items: ContextMenuItem[] = [
        {
          label: t('contextMenu.edit'),
          onClick: () => {
            dispatch({ type: 'OPEN_EDIT_TAB_MODAL', tabId });
          },
        },
      ];

      setMenuState({
        isOpen: true,
        position: { x: e.clientX, y: e.clientY },
        items,
      });
    },
    [dispatch, t],
  );

  return {
    menuState,
    closeMenu,
    openKeyContextMenu,
    openTabContextMenu,
  };
}
