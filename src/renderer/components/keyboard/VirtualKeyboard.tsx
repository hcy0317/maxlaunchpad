import type { ComponentProps, ReactElement, ReactNode } from 'react';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';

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
  const { menuState, closeMenu, openKeyContextMenu, openTabContextMenu } = useContextMenu();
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
  const zoneRef = useRef<HTMLDivElement>(null);
  const numRowRef = useRef<HTMLDivElement>(null);
  const letterRowRef = useRef<HTMLDivElement>(null);
  const indicatorRef = useRef<HTMLDivElement>(null);
  const indicatorReadyRef = useRef(false);
  const prevTabIdRef = useRef(activeTabId);
  const glideParityRef = useRef<0 | 1>(0);

  const matches = useMemo(
    () => selectMatchingKeys(profile.keys, searchQuery),
    [profile.keys, searchQuery],
  );
  const isSearching = searchQuery.trim().length > 0;
  const hideEmpty = hideElements.emptyButtons && !isDragDropMode;

  useLayoutEffect(() => {
    const numRowEl = numRowRef.current;
    const indicatorEl = indicatorRef.current;
    if (!numRowEl || !indicatorEl) return;

    const updateIndicator = () => {
      const activeBtn = numRowEl.querySelector<HTMLElement>(`[data-tab-id="${activeTabId}"]`);
      if (activeBtn) {
        indicatorEl.style.setProperty('--tab-pill-x', `${activeBtn.offsetLeft}px`);
        indicatorEl.style.setProperty('--tab-pill-w', `${activeBtn.offsetWidth}px`);
      }
      indicatorEl.style.setProperty(
        '--tab-pill-opacity',
        activeBtn && !activeBtn.classList.contains('hidden') ? '1' : '0',
      );
    };

    updateIndicator();

    let observer: ResizeObserver | undefined;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(updateIndicator);
      observer.observe(numRowEl);
    }

    let rafId: number | undefined;
    if (!indicatorReadyRef.current) {
      indicatorEl.dataset.ready = 'false';
      rafId = window.requestAnimationFrame(() => {
        indicatorReadyRef.current = true;
        if (indicatorRef.current) {
          indicatorRef.current.dataset.ready = 'true';
        }
      });
    }

    return () => {
      observer?.disconnect();
      if (rafId !== undefined) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [activeTabId, searchQuery, matches, profile.tabs]);

  useLayoutEffect(() => {
    const prevTabId = prevTabIdRef.current;
    if (prevTabId === activeTabId) return;
    prevTabIdRef.current = activeTabId;
    const prevIndex = NUM_KEYS.indexOf(prevTabId as (typeof NUM_KEYS)[number]);
    const nextIndex = NUM_KEYS.indexOf(activeTabId as (typeof NUM_KEYS)[number]);
    const direction = nextIndex > prevIndex ? 'right' : 'left';
    const nextParity: 0 | 1 = glideParityRef.current === 0 ? 1 : 0;
    glideParityRef.current = nextParity;
    const letterRowEl = letterRowRef.current;
    if (!letterRowEl) return;
    letterRowEl.dataset.tabGlide = `${direction}-${nextParity}`;
    const timerId = window.setTimeout(() => {
      if (letterRowRef.current) {
        delete letterRowRef.current.dataset.tabGlide;
      }
    }, 260);
    return () => {
      window.clearTimeout(timerId);
    };
  }, [activeTabId]);

  useEffect(() => {
    const activeTimers = new Map<HTMLElement, number>();

    const handleKeyLaunch = (event: Event) => {
      const detail = (event as CustomEvent<{ tabId?: string; keyId?: string }>).detail;
      if (!detail?.tabId || !detail?.keyId) return;
      const zoneEl = zoneRef.current;
      if (!zoneEl) return;
      const keyEl = Array.from(zoneEl.querySelectorAll<HTMLElement>('.key-btn[data-key-id]')).find(
        (el) => el.dataset.tabId === detail.tabId && el.dataset.keyId === detail.keyId,
      );
      if (!keyEl) return;
      const prevTimer = activeTimers.get(keyEl);
      if (prevTimer !== undefined) {
        window.clearTimeout(prevTimer);
      }
      keyEl.classList.remove('is-launching');
      void keyEl.offsetWidth;
      keyEl.classList.add('is-launching');
      const timerId = window.setTimeout(() => {
        activeTimers.delete(keyEl);
        keyEl.classList.remove('is-launching');
      }, 240);
      activeTimers.set(keyEl, timerId);
    };

    window.addEventListener('ml:key-launch', handleKeyLaunch);
    return () => {
      window.removeEventListener('ml:key-launch', handleKeyLaunch);
      activeTimers.forEach((timerId, el) => {
        window.clearTimeout(timerId);
        el.classList.remove('is-launching');
      });
      activeTimers.clear();
    };
  }, []);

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

  function renderKey(tabId: string, keyId: string) {
    const keyConfig = selectKeyConfig(profile.keys, tabId, keyId);
    const filteredOut = matches !== null && !matches.get(tabId)?.has(keyId);
    const isHidden = filteredOut || (hideEmpty && !keyConfig?.filePath);
    return (
      <KeyButton
        key={keyId}
        keyId={keyId}
        tabId={tabId}
        keyConfig={keyConfig}
        isHidden={isHidden}
        isSearchMatch={isSearching && !isHidden}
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
    <div
      ref={zoneRef}
      className={`keyboard-zone${hideElements.rowF ? ' f-row-hidden' : ''}${compactClass}`}
    >
      {!hideElements.rowF && (
        <div className="keyboard-row f-keys-row" data-layout-row="rowF">
          {FUNCTION_KEYS.map((keyId) => renderKey('F', keyId))}
        </div>
      )}
      <div
        className={`tabbed-keyboard-panel${visibleRowCount === 0 ? ' letter-rows-hidden' : ''}${compactClass}`}
      >
        <div className="keyboard-row num-keys-row" ref={numRowRef}>
          <div className="tab-active-indicator" aria-hidden="true" ref={indicatorRef} />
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
          ref={letterRowRef}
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
