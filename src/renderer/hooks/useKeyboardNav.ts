import { useEffect, useEffectEvent } from 'react';

import {
  DEFAULT_MENU_REVEAL_KEY,
  FUNCTION_KEYS,
  LETTER_KEYS,
  NUM_KEYS,
} from '../../shared/constants';
import type { MenuRevealKey } from '../../shared/types';
import { selectKeyConfig } from '../state/selectors';
import { useAppState, useDispatch } from '../state/store';
import { useLaunchProgram } from './useLaunchProgram';

/**
 * Hook for keyboard and mouse navigation
 * - Number keys 1-0: Direct tab switch
 * - Arrow keys: Tab navigation
 * - Escape: Close modal or hide window
 * - Ctrl/Cmd+F: Focus search
 * - F1-F10: Launch function keys
 * - Letter keys: Launch current tab keys
 * - Mouse wheel over keyboard: Tab navigation
 * - Configured reveal key: Temporarily show hidden menu
 */
export function useKeyboardNav() {
  const state = useAppState();
  const dispatch = useDispatch();
  const launchProgram = useLaunchProgram({ hideWindowOnSuccess: true });

  const isMenuHidden = state.settings?.hideElements.menu === true;
  const menuRevealKey = state.settings?.menuRevealKey ?? DEFAULT_MENU_REVEAL_KEY;

  function navigateTab(delta: 1 | -1) {
    const currentIndex = NUM_KEYS.indexOf(state.ui.activeTabId as (typeof NUM_KEYS)[number]);
    const newIndex = currentIndex + delta;
    if (newIndex >= 0 && newIndex < NUM_KEYS.length) {
      dispatch({ type: 'SET_ACTIVE_TAB', tabId: NUM_KEYS[newIndex] });
    }
  }

  // Read the latest committed bindings and UI without resubscribing on every state change.
  const handleKey = useEffectEvent((e: KeyboardEvent) => {
    if (isMenuHidden && getMenuRevealKeyFromKeyboardEvent(e) === menuRevealKey) {
      dispatch({ type: 'SET_MENU_REVEAL_KEY_PRESSED', pressed: e.type === 'keydown' });
    }
    if (
      e.type === 'keyup' ||
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLTextAreaElement
    ) {
      return;
    }

    const key = e.key;
    if (NUM_KEYS.includes(key as (typeof NUM_KEYS)[number])) {
      dispatch({ type: 'SET_ACTIVE_TAB', tabId: key });
      return;
    }

    if (key === 'ArrowLeft' || key === 'ArrowRight') {
      e.preventDefault();
      navigateTab(key === 'ArrowRight' ? 1 : -1);
      return;
    }

    if (key === 'Escape') {
      if (state.ui.modal.type !== 'none') {
        dispatch({ type: 'CLOSE_MODAL' });
      } else {
        void window.electronAPI.hideWindow();
      }
      return;
    }

    if ((e.ctrlKey || e.metaKey) && key.toLowerCase() === 'f') {
      e.preventDefault();
      document.getElementById('search-input')?.focus();
      return;
    }

    const isFunctionKey = FUNCTION_KEYS.includes(key as (typeof FUNCTION_KEYS)[number]);
    const keyId = isFunctionKey ? key : key.toUpperCase();
    if (isFunctionKey) {
      e.preventDefault();
    } else if (!LETTER_KEYS.includes(keyId as (typeof LETTER_KEYS)[number])) {
      return;
    }
    const tabId = isFunctionKey ? 'F' : state.ui.activeTabId;
    const keyConfig = selectKeyConfig(state.profile?.keys, tabId, keyId);
    if (keyConfig) {
      if (keyConfig.filePath) {
        window.dispatchEvent(new CustomEvent('ml:key-launch', { detail: { tabId, keyId } }));
      }
      void launchProgram(keyConfig);
    }
  });

  const handleWheel = useEffectEvent((e: WheelEvent) => {
    if (state.ui.modal.type !== 'none') return;
    if (!(e.target instanceof Element) || !e.target.closest('.keyboard-zone')) return;
    e.preventDefault();
    navigateTab(e.deltaY > 0 ? 1 : -1);
  });

  useEffect(() => {
    window.addEventListener('keydown', handleKey);
    window.addEventListener('keyup', handleKey);
    window.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      window.removeEventListener('keydown', handleKey);
      window.removeEventListener('keyup', handleKey);
      window.removeEventListener('wheel', handleWheel);
    };
  }, []);

  useEffect(() => {
    if (!isMenuHidden && state.ui.isMenuRevealKeyPressed) {
      dispatch({ type: 'SET_MENU_REVEAL_KEY_PRESSED', pressed: false });
    }
  }, [isMenuHidden, state.ui.isMenuRevealKeyPressed, dispatch]);
}

function getMenuRevealKeyFromKeyboardEvent(event: KeyboardEvent): MenuRevealKey | null {
  if (event.key === 'Control' || event.code === 'ControlLeft' || event.code === 'ControlRight') {
    return 'Ctrl';
  }
  if (event.key === 'Shift' || event.code === 'ShiftLeft' || event.code === 'ShiftRight') {
    return 'Shift';
  }
  if (event.key === 'Alt' || event.code === 'AltLeft' || event.code === 'AltRight') {
    return 'Alt';
  }
  if (
    event.key === 'Meta' ||
    event.key === 'OS' ||
    event.code === 'MetaLeft' ||
    event.code === 'MetaRight'
  ) {
    return 'Win';
  }
  return null;
}
