import type { MouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import { useEffect, useRef, useState } from 'react';

import type { KeyMoveLocation } from '../../state/store';

type Move =
  | {
      kind: 'key';
      source: KeyMoveLocation;
      onMove?: (source: KeyMoveLocation, target: KeyMoveLocation) => void;
    }
  | { kind: 'tab'; source: string; onMove?: (source: string, target: string) => void };

const LONG_PRESS_MS = 200;
const CLICK_TOLERANCE_PX = 8;

function findTarget(move: Move, event: PointerEvent): HTMLElement | null {
  const selector =
    move.kind === 'tab' ? '.num-key-btn[data-tab-id]' : '.key-btn[data-tab-id][data-key-id]';
  const element = document.elementFromPoint(event.clientX, event.clientY);
  const target = element?.closest<HTMLElement>(selector);
  if (!target || target.classList.contains('hidden')) return null;
  const { tabId, keyId } = target.dataset;
  if (!tabId) return null;
  if (move.kind === 'tab') return tabId === move.source ? null : target;
  if (!keyId || (tabId === move.source.tabId && keyId === move.source.keyId)) return null;
  return target;
}

export function useLongPressMove(move: Move) {
  const [isMoveSource, setIsMoveSource] = useState(false);
  const stopGesture = useRef<(() => void) | null>(null);
  const clickGuard = useRef<number | null>(null);

  function clearClickGuard() {
    if (clickGuard.current !== null) {
      window.clearTimeout(clickGuard.current);
      clickGuard.current = null;
    }
  }

  useEffect(
    () => () => {
      stopGesture.current?.();
      clearClickGuard();
    },
    [],
  );

  function handlePointerDown(e: ReactPointerEvent<HTMLButtonElement>) {
    if (e.button > 0 || !move.onMove) return;
    stopGesture.current?.();
    clearClickGuard();

    const { clientX, clientY, pointerId } = e;
    const activeClass = `${move.kind}-move-active`;
    const targetClass = move.kind === 'tab' ? 'tab-move-target' : 'move-target';
    let phase: 'pending' | 'canceled' | 'moving' = 'pending';
    let target: HTMLElement | null = null;
    const timer = window.setTimeout(() => {
      phase = 'moving';
      document.body.classList.add(activeClass);
      setIsMoveSource(true);
    }, LONG_PRESS_MS);

    function cleanup() {
      window.clearTimeout(timer);
      document.removeEventListener('pointermove', handleMove);
      document.removeEventListener('pointerup', handleUp);
      document.removeEventListener('pointercancel', handleCancel);
      if (phase === 'moving') {
        document.body.classList.remove(activeClass);
        target?.classList.remove(targetClass);
        setIsMoveSource(false);
      }
      stopGesture.current = null;
    }

    function handleMove(event: PointerEvent) {
      if (event.pointerId !== pointerId || phase === 'canceled') return;
      if (phase === 'pending') {
        if (Math.hypot(event.clientX - clientX, event.clientY - clientY) > CLICK_TOLERANCE_PX) {
          phase = 'canceled';
          window.clearTimeout(timer);
        }
        return;
      }
      event.preventDefault();
      const next = findTarget(move, event);
      if (target !== next) {
        target?.classList.remove(targetClass);
        target = next;
        target?.classList.add(targetClass);
      }
    }

    function handleUp(event: PointerEvent) {
      if (event.pointerId !== pointerId) return;
      if (phase !== 'pending') {
        event.preventDefault();
        // Only suppress the synthetic click that can follow this pointerup.
        clickGuard.current = window.setTimeout(clearClickGuard, 0);
      }
      const destination = phase === 'moving' ? findTarget(move, event)?.dataset : null;
      cleanup();
      if (!destination?.tabId) return;
      if (move.kind === 'tab') {
        move.onMove?.(move.source, destination.tabId);
      } else if (destination.keyId) {
        move.onMove?.(move.source, { tabId: destination.tabId, keyId: destination.keyId });
      }
    }

    function handleCancel(event: PointerEvent) {
      if (event.pointerId === pointerId) cleanup();
    }

    stopGesture.current = cleanup;
    document.addEventListener('pointermove', handleMove);
    document.addEventListener('pointerup', handleUp);
    document.addEventListener('pointercancel', handleCancel);
  }

  function consumeMoveClick(e: MouseEvent<HTMLButtonElement>) {
    if (clickGuard.current === null) return false;
    clearClickGuard();
    e.preventDefault();
    e.stopPropagation();
    return true;
  }

  return { isMoveSource, handlePointerDown, consumeMoveClick };
}
