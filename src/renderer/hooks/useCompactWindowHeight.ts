import { useEffect, useLayoutEffect, useRef } from 'react';

import type { HideElements } from '../../shared/types';
import { useAppState } from '../state/store';

type CompactRowKey = 'rowF' | 'row1' | 'row2' | 'row3';
type CompactHiddenRows = Record<CompactRowKey, boolean>;
type RowMeasurements = Partial<Record<CompactRowKey, number>>;
type RowHeights = { functionHeight: number; letterHeight: number };

const COMPACT_ROW_KEYS: readonly CompactRowKey[] = ['rowF', 'row1', 'row2', 'row3'];
const LETTER_ROW_KEYS: readonly CompactRowKey[] = ['row1', 'row2', 'row3'];
const STARTUP_COMPACT_CHECK_DELAY_MS = 120;
const STARTUP_COMPACT_MAX_ATTEMPTS = 40;
const CUSTOM_STYLE_ID = 'custom-style';
const FUNCTION_HEIGHT = '--keyboard-f-row-height';
const LETTER_HEIGHT = '--keyboard-letter-row-height';

function pickHiddenRows(hideElements: HideElements): CompactHiddenRows {
  return {
    rowF: hideElements.rowF,
    row1: hideElements.row1,
    row2: hideElements.row2,
    row3: hideElements.row3,
  };
}

function parseCssPx(value: string): number {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function readRowHeight(rowKey: CompactRowKey): number | undefined {
  const row = document.querySelector<HTMLElement>(`[data-layout-row="${rowKey}"]`);
  if (!row) return undefined;
  let height = row.getBoundingClientRect().height;
  row.querySelectorAll('.key-btn').forEach((button) => {
    height = Math.max(height, button.getBoundingClientRect().height);
  });
  return height;
}

function publishHeight(name: string, height: number): void {
  const style = document.documentElement.style;
  const value = `${height}px`;
  if (Number.isFinite(height) && height > 0 && style.getPropertyValue(name) !== value) {
    style.setProperty(name, value);
  }
}

function readFlex(style: CSSStyleDeclaration, name: string, fallback: number): number {
  const value = Number.parseFloat(style.getPropertyValue(name));
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

// A compact startup may have no full-layout measurements yet. Infer the original
// heights once, then retain them even when a shrink changes the visible grid.
function measureRowHeights(
  root: CSSStyleDeclaration | null,
  keyboardZone: Element,
  letterStyle: CSSStyleDeclaration,
  keyboardGap: number,
  letterGap: number,
): RowHeights | null {
  const visibleHeights = LETTER_ROW_KEYS.map(readRowHeight).filter(
    (height): height is number => height !== undefined,
  );
  const visibleMean = average(visibleHeights);
  const measuredFunction = readRowHeight('rowF') ?? 0;
  if (!root) return { functionHeight: measuredFunction, letterHeight: visibleMean ?? 0 };

  if (visibleMean && visibleHeights.length < LETTER_ROW_KEYS.length) {
    const letterHeight = (visibleMean * visibleHeights.length) / LETTER_ROW_KEYS.length;
    const cap = letterHeight * 0.9;
    return {
      functionHeight: measuredFunction > 0 ? Math.min(measuredFunction, cap) : cap,
      letterHeight,
    };
  }

  const keyboardHeight = keyboardZone.getBoundingClientRect().height;
  if (keyboardHeight <= 0) return null;
  const numHeight = document.querySelector('.num-keys-row')?.getBoundingClientRect().height ?? 0;
  const functionFlex = readFlex(root, '--keyboard-f-row-flex', 0.6);
  const panelFlex = readFlex(root, '--keyboard-panel-row-flex', 3);
  const available = Math.max(0, keyboardHeight - keyboardGap);
  const functionHeight = available * (functionFlex / (functionFlex + panelFlex));
  const letterSpace = Math.max(0, available - functionHeight - (numHeight > 0 ? numHeight : 40));
  const letterHeight = Math.max(
    0,
    (letterSpace - parseCssPx(letterStyle.paddingTop) - letterGap * (LETTER_ROW_KEYS.length - 1)) /
      LETTER_ROW_KEYS.length,
  );
  return { functionHeight, letterHeight };
}

function measureRowContributions(compact: boolean): RowMeasurements {
  const keyboardZone = document.querySelector('.keyboard-zone');
  const letterRows = document.querySelector('.letter-keys-row');
  if (!keyboardZone || !letterRows) return {};
  const keyboardGap = parseCssPx(window.getComputedStyle(keyboardZone).rowGap);
  const letterStyle = window.getComputedStyle(letterRows);
  const letterGap = parseCssPx(letterStyle.rowGap);
  const root = compact ? window.getComputedStyle(document.documentElement) : null;
  let heights = root && {
    functionHeight: parseCssPx(root.getPropertyValue(FUNCTION_HEIGHT)),
    letterHeight: parseCssPx(root.getPropertyValue(LETTER_HEIGHT)),
  };
  if (!heights || heights.functionHeight <= 0 || heights.letterHeight <= 0) {
    heights = measureRowHeights(root, keyboardZone, letterStyle, keyboardGap, letterGap);
    if (!heights) return {};
    // Finish all geometry reads before either write to avoid a second layout.
    publishHeight(FUNCTION_HEIGHT, heights.functionHeight);
    publishHeight(LETTER_HEIGHT, heights.letterHeight);
  }
  const { functionHeight, letterHeight } = heights;
  const measurements: RowMeasurements = {};
  if (functionHeight > 0) measurements.rowF = functionHeight + keyboardGap;
  if (letterHeight > 0) {
    for (const key of LETTER_ROW_KEYS) measurements[key] = letterHeight + letterGap;
  }
  return measurements;
}

function average(values: number[]): number | null {
  const finiteValues = values.filter((value) => Number.isFinite(value) && value > 0);
  if (finiteValues.length === 0) return null;
  return finiteValues.reduce((sum, value) => sum + value, 0) / finiteValues.length;
}

function getFallbackContribution(rowKey: CompactRowKey, measurements: RowMeasurements): number {
  const measured = measurements[rowKey];
  if (measured && measured > 0) {
    return measured;
  }

  const averageLetterRow = average(LETTER_ROW_KEYS.map((key) => measurements[key] ?? 0));
  if (rowKey === 'rowF') {
    if (averageLetterRow) {
      return Math.max(72, averageLetterRow * 0.72);
    }
    return Math.max(72, Math.round(window.innerHeight * 0.16));
  }

  if (averageLetterRow) {
    return averageLetterRow;
  }

  const functionRow = measurements.rowF;
  if (functionRow && functionRow > 0) {
    return Math.max(80, functionRow * 1.3);
  }

  return Math.max(80, Math.round(window.innerHeight * 0.22));
}

function hasHiddenRowsChanged(previous: CompactHiddenRows, next: CompactHiddenRows): boolean {
  return COMPACT_ROW_KEYS.some((rowKey) => previous[rowKey] !== next[rowKey]);
}

function hasAnyHiddenRow(hideElements: HideElements): boolean {
  return COMPACT_ROW_KEYS.some((rowKey) => hideElements[rowKey]);
}

function getCompactWindowContentDelta(): number | null {
  const panel = document.querySelector<HTMLElement>('.tabbed-keyboard-panel');
  const app = document.querySelector<HTMLElement>('.app-container');
  if (!panel || !app) {
    return null;
  }

  const appBottomPadding = parseCssPx(window.getComputedStyle(app).paddingBottom);
  const panelBottom = panel.getBoundingClientRect().bottom;
  if (!Number.isFinite(panelBottom) || panelBottom <= 0) {
    return null;
  }

  const desiredWindowHeight = panelBottom + appBottomPadding;
  return Math.round(desiredWindowHeight - window.innerHeight);
}

function isCustomStyleReady(customStyle: string | undefined): boolean {
  return !customStyle || Boolean(document.getElementById(CUSTOM_STYLE_ID));
}

function toWindowHeightDelta(cssPixelDelta: number): number {
  return Math.round(cssPixelDelta);
}

export function useCompactWindowHeight(): void {
  const state = useAppState();
  const hideElements = state.settings?.hideElements;
  const customStyle = state.settings?.customStyle;
  const previousHiddenRowsRef = useRef<CompactHiddenRows | null>(null);
  const measurementsRef = useRef<RowMeasurements>({});
  const hasRunStartupCompactionRef = useRef(false);

  useEffect(() => {
    if (!hideElements) {
      return;
    }

    const compact = hasAnyHiddenRow(hideElements);
    let frame = 0;
    let scheduled = false;
    const updateMeasurements = () => {
      if (scheduled) return;
      scheduled = true;
      frame = window.requestAnimationFrame(() => {
        scheduled = false;
        measurementsRef.current = {
          ...measurementsRef.current,
          ...measureRowContributions(compact),
        };
      });
    };

    updateMeasurements();
    const keyboardZone = document.querySelector('.keyboard-zone');
    const letterRows = document.querySelector('.letter-keys-row');
    let resizeObserver: ResizeObserver | undefined;
    if (typeof ResizeObserver !== 'undefined' && keyboardZone && letterRows) {
      resizeObserver = new ResizeObserver(updateMeasurements);
      resizeObserver.observe(keyboardZone);
      resizeObserver.observe(letterRows);
    }
    // A media query can change row gaps inside a fixed-size keyboard.
    let viewportWidth = window.innerWidth;
    let viewportHeight = window.innerHeight;
    const handleResize = () => {
      if (
        resizeObserver &&
        viewportWidth === window.innerWidth &&
        viewportHeight === window.innerHeight
      ) {
        return;
      }
      viewportWidth = window.innerWidth;
      viewportHeight = window.innerHeight;
      updateMeasurements();
    };
    window.addEventListener('resize', handleResize);

    return () => {
      if (scheduled) window.cancelAnimationFrame(frame);
      resizeObserver?.disconnect();
      window.removeEventListener('resize', handleResize);
    };
  }, [hideElements]);

  useLayoutEffect(() => {
    if (!hideElements) {
      return;
    }

    const nextHiddenRows = pickHiddenRows(hideElements);
    const previousHiddenRows = previousHiddenRowsRef.current;
    previousHiddenRowsRef.current = nextHiddenRows;

    if (!previousHiddenRows || !hasHiddenRowsChanged(previousHiddenRows, nextHiddenRows)) {
      return;
    }

    let delta = 0;
    for (const rowKey of COMPACT_ROW_KEYS) {
      if (previousHiddenRows[rowKey] === nextHiddenRows[rowKey]) {
        continue;
      }

      const contribution = getFallbackContribution(rowKey, measurementsRef.current);
      delta += nextHiddenRows[rowKey] ? -contribution : contribution;
    }

    if (Math.abs(delta) >= 1) {
      void window.electronAPI.resizeWindowByHeightDelta(toWindowHeightDelta(delta));
    }
  }, [hideElements]);

  useEffect(() => {
    if (!hideElements || hasRunStartupCompactionRef.current) {
      return;
    }

    if (!hasAnyHiddenRow(hideElements)) {
      hasRunStartupCompactionRef.current = true;
      return;
    }

    let frame = 0;
    let timer = 0;
    let attempts = 0;
    let pendingWaitAttempts = 0;
    let isCancelled = false;
    let pendingResizeInnerHeight: number | null = null;

    const scheduleAttempt = () => {
      timer = window.setTimeout(() => {
        frame = window.requestAnimationFrame(() => {
          if (isCancelled) {
            return;
          }

          attempts += 1;

          if (pendingResizeInnerHeight !== null) {
            if (window.innerHeight === pendingResizeInnerHeight) {
              pendingWaitAttempts += 1;
              if (pendingWaitAttempts >= STARTUP_COMPACT_MAX_ATTEMPTS) {
                hasRunStartupCompactionRef.current = true;
                return;
              }

              scheduleAttempt();
              return;
            }

            pendingResizeInnerHeight = null;
            pendingWaitAttempts = 0;
          }

          if (!isCustomStyleReady(customStyle)) {
            if (attempts >= STARTUP_COMPACT_MAX_ATTEMPTS) {
              hasRunStartupCompactionRef.current = true;
              return;
            }
            scheduleAttempt();
            return;
          }

          const delta = getCompactWindowContentDelta();
          if (delta === null) {
            if (attempts >= STARTUP_COMPACT_MAX_ATTEMPTS) {
              hasRunStartupCompactionRef.current = true;
              return;
            }
            scheduleAttempt();
            return;
          }

          if (delta <= -2) {
            pendingResizeInnerHeight = window.innerHeight;
            pendingWaitAttempts = 0;
            void Promise.resolve(
              window.electronAPI.resizeWindowByHeightDelta(toWindowHeightDelta(delta)),
            )
              .catch((): void => undefined)
              .then(() => {
                if (isCancelled) {
                  return;
                }
                if (attempts >= STARTUP_COMPACT_MAX_ATTEMPTS) {
                  hasRunStartupCompactionRef.current = true;
                  return;
                }
                scheduleAttempt();
              });
            return;
          }

          if (attempts >= STARTUP_COMPACT_MAX_ATTEMPTS) {
            hasRunStartupCompactionRef.current = true;
            return;
          }

          scheduleAttempt();
        });
      }, STARTUP_COMPACT_CHECK_DELAY_MS);
    };

    scheduleAttempt();

    return () => {
      isCancelled = true;
      window.clearTimeout(timer);
      if (frame) {
        window.cancelAnimationFrame(frame);
      }
    };
  }, [hideElements, customStyle]);
}
