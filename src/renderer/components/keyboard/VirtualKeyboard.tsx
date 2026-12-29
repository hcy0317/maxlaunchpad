import type { ComponentProps, ReactElement, ReactNode } from 'react';
import { memo, useCallback, useEffect, useMemo, useRef } from 'react';

import { FUNCTION_KEYS, LETTER_KEYS_LAYOUT, NUM_KEYS } from '../../../shared/constants';
import type { HideElements, KeyboardProfile, KeyConfig } from '../../../shared/types';
import { useContextMenu } from '../../hooks/useContextMenu';
import { useLaunchProgram } from '../../hooks/useLaunchProgram';
import { selectKeyConfig, selectMatchingKeys, selectTabLabel } from '../../state/selectors';
import type { KeyMoveLocation } from '../../state/store';
import { useAppState, useDispatch } from '../../state/store';
import { ContextMenu } from '../common/ContextMenu';
import { KeyButton } from './KeyButton';
import { NumButton } from './NumButton';

const LETTER_KEY_ROWS = [
  { id: 'row1', keys: LETTER_KEYS_LAYOUT[0] },
  { id: 'row2', keys: LETTER_KEYS_LAYOUT[1] },
  { id: 'row3', keys: LETTER_KEYS_LAYOUT[2] },
] as const;

export function VirtualKeyboard(): ReactElement {
  const { profile, settings, ui } = useAppState();
  const { menuState, openKeyContextMenu, openTabContextMenu, closeMenu } = useContextMenu();
  const launchProgram = useLaunchProgram({ hideWindowOnSuccess: true });

  return (
    <KeyboardGrid
      profile={profile!}
      hideElements={settings!.hideElements}
      activeTabId={ui.activeTabId}
      searchQuery={ui.searchQuery}
      isDragDropMode={ui.isDragDropMode}
      onLaunch={launchProgram}
      onKeyContextMenu={openKeyContextMenu}
      onTabContextMenu={openTabContextMenu}
    >
      {menuState.isOpen && (
        <ContextMenu items={menuState.items} position={menuState.position} onClose={closeMenu} />
      )}
    </KeyboardGrid>
  );
}

interface KeyboardGridProps {
  profile: KeyboardProfile;
  hideElements: HideElements;
  activeTabId: string;
  searchQuery: string;
  isDragDropMode: boolean;
  onLaunch: (key: KeyConfig) => void;
  onKeyContextMenu: ComponentProps<typeof KeyButton>['onContextMenu'];
  onTabContextMenu: ComponentProps<typeof NumButton>['onContextMenu'];
  children: ReactNode;
}

// Keep unrelated context updates (modals, menu reveal, save acknowledgements) out of the grid.
const KeyboardGrid = memo(function KeyboardGrid({
  profile,
  hideElements,
  activeTabId,
  searchQuery,
  isDragDropMode,
  onLaunch,
  onKeyContextMenu,
  onTabContextMenu,
  children,
}: KeyboardGridProps) {
  const dispatch = useDispatch();
  const prevTabIdRef = useRef<string>(activeTabId);

  const matches = useMemo(
    () => selectMatchingKeys(profile.keys, searchQuery),
    [profile.keys, searchQuery],
  );
  const hideEmpty = hideElements.emptyButtons && !isDragDropMode;
  const handleTabClick = useCallback(
    (tabId: string) => dispatch({ type: 'SET_ACTIVE_TAB', tabId }),
    [dispatch],
  );
  const handleMoveTab = useCallback(
    (sourceTabId: string, targetTabId: string) =>
      dispatch({ type: 'MOVE_TAB', sourceTabId, targetTabId }),
    [dispatch],
  );
  const handleMoveKey = useCallback(
    (source: KeyMoveLocation, target: KeyMoveLocation) =>
      dispatch({ type: 'MOVE_KEY', source, target }),
    [dispatch],
  );
  const handleEditKey = useCallback(
    (tabId: string, keyId: string, keyConfig: KeyConfig | undefined) => {
      dispatch({
        type: 'OPEN_EDIT_KEY_MODAL',
        key: keyConfig ?? { tabId, id: keyId, label: '', filePath: '' },
      });
    },
    [dispatch],
  );

  // Clear any stale button focus on tab switch so no stray focus box flashes
  useEffect(() => {
    const prevTabId = prevTabIdRef.current;
    prevTabIdRef.current = activeTabId;
    if (prevTabId === activeTabId) return;

    const activeEl = document.activeElement;
    if (activeEl instanceof HTMLElement && activeEl.closest('.keyboard-zone')) {
      activeEl.blur();
    }
  }, [activeTabId]);

  function renderKey(tabId: string, keyId: string) {
    const keyConfig = selectKeyConfig(profile.keys, tabId, keyId);
    const filteredOut = matches !== null && !matches.get(tabId)?.has(keyId);
    return (
      <KeyButton
        key={keyId}
        keyId={keyId}
        tabId={tabId}
        keyConfig={keyConfig}
        isHidden={filteredOut || (hideEmpty && !keyConfig?.filePath)}
        hideIcon={hideElements.buttonIcons}
        hideText={hideElements.buttonText}
        onClick={onLaunch}
        onEdit={handleEditKey}
        onContextMenu={onKeyContextMenu}
        onMoveKey={handleMoveKey}
      />
    );
  }

  const visibleLetterRows = LETTER_KEY_ROWS.filter((row) => !hideElements[row.id]);
  const visibleRowCount = visibleLetterRows.length;
  const compactClass =
    visibleRowCount < LETTER_KEY_ROWS.length
      ? ` letter-rows-compact visible-letter-rows-${visibleRowCount}`
      : '';

  return (
    <div className={`keyboard-zone${hideElements.rowF ? ' f-row-hidden' : ''}${compactClass}`}>
      {!hideElements.rowF && (
        <div className="keyboard-row f-keys-row" data-layout-row="rowF">
          {FUNCTION_KEYS.map((keyId) => renderKey('F', keyId))}
        </div>
      )}
      <div
        className={`tabbed-keyboard-panel${visibleRowCount === 0 ? ' letter-rows-hidden' : ''}${compactClass}`}
      >
        <div className="keyboard-row num-keys-row">
          {NUM_KEYS.map((keyId) => (
            <NumButton
              key={keyId}
              keyId={keyId}
              label={selectTabLabel(profile.tabs, keyId) ?? ''}
              isSelected={activeTabId === keyId}
              isHidden={matches !== null && !matches.has(keyId)}
              onClick={handleTabClick}
              onContextMenu={onTabContextMenu}
              onMoveTab={handleMoveTab}
            />
          ))}
        </div>
        <div
          className={`keyboard-row letter-keys-row${visibleRowCount === 0 ? ' rows-hidden' : ''}${compactClass}`}
        >
          {visibleLetterRows.map((row) => (
            <div key={row.id} className="letter-key-grid-row" data-layout-row={row.id}>
              {row.keys.map((keyId) => renderKey(activeTabId, keyId))}
            </div>
          ))}
        </div>
      </div>
      {children}
    </div>
  );
});
