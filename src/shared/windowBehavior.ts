import { DEFAULT_WINDOW_SIZE } from './constants';
import type { AppSettings, WindowSize, WindowSizeRatio } from './types';

export interface WorkArea {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WindowInteractionState {
  lockWindowCenter: boolean;
  isDragDropMode: boolean;
}

type DisplayLayout = { bounds: WindowSize; workArea: WindowSize };
type SavedLayout = Pick<
  AppSettings,
  'windowSizeRatio' | 'contentScaleRatio' | 'windowSize' | 'windowScaleBasis'
>;
export type WindowLayout = Required<Pick<SavedLayout, 'windowSizeRatio' | 'contentScaleRatio'>>;

const MIN_WINDOW_SIZE: WindowSize = { width: 480, height: 120 };
const WINDOW_EDGE_MARGIN = 16;

function clamp(value: number, min: number, max: number): number {
  if (max < min) return max;
  return Math.min(Math.max(Math.round(value), min), max);
}

export function shouldAllowWindowMovement(state: WindowInteractionState): boolean {
  return !state.lockWindowCenter;
}

export function shouldAllowWindowResize(state: WindowInteractionState): boolean {
  void state;
  return true;
}

export function shouldPersistWindowSize(state: WindowInteractionState): boolean {
  void state;
  return true;
}

export function constrainWindowSizeToWorkArea(
  size: WindowSize,
  workArea: Pick<WorkArea, 'width' | 'height'>,
): WindowSize {
  const availableWidth = Math.max(1, workArea.width - WINDOW_EDGE_MARGIN * 2);
  const availableHeight = Math.max(1, workArea.height - WINDOW_EDGE_MARGIN * 2);
  const minWidth = Math.min(MIN_WINDOW_SIZE.width, availableWidth);
  const minHeight = Math.min(MIN_WINDOW_SIZE.height, availableHeight);

  return {
    width: clamp(size.width, minWidth, availableWidth),
    height: clamp(size.height, minHeight, availableHeight),
  };
}

// Legacy absolute-size anchors are read once during migration and never persisted again.
export function getLegacyDisplayScaleFactor(
  scaleBasis: Pick<WorkArea, 'width' | 'height'>,
  targetWorkArea: Pick<WorkArea, 'width' | 'height'>,
): number {
  if (
    !Number.isFinite(scaleBasis.width) ||
    !Number.isFinite(scaleBasis.height) ||
    !Number.isFinite(targetWorkArea.width) ||
    !Number.isFinite(targetWorkArea.height) ||
    scaleBasis.width <= 0 ||
    scaleBasis.height <= 0 ||
    targetWorkArea.width <= 0 ||
    targetWorkArea.height <= 0
  ) {
    return 1;
  }

  return Math.min(
    targetWorkArea.width / scaleBasis.width,
    targetWorkArea.height / scaleBasis.height,
  );
}

export function getLegacyDisplayAwareWindowSize(
  size: WindowSize,
  scaleBasis: Pick<WorkArea, 'width' | 'height'>,
  targetWorkArea: Pick<WorkArea, 'width' | 'height'>,
): WindowSize {
  const basisSize = constrainWindowSizeToWorkArea(size, scaleBasis);
  const scaleFactor = getLegacyDisplayScaleFactor(scaleBasis, targetWorkArea);

  return constrainWindowSizeToWorkArea(
    {
      width: basisSize.width * scaleFactor,
      height: basisSize.height * scaleFactor,
    },
    targetWorkArea,
  );
}

export function getWindowSizeRatio(
  size: WindowSize,
  displayBounds: Pick<WorkArea, 'width' | 'height'>,
): WindowSizeRatio {
  return {
    width: size.width / Math.max(1, displayBounds.width),
    height: size.height / Math.max(1, displayBounds.height),
  };
}

export function getWindowSizeFromRatio(
  ratio: WindowSizeRatio,
  displayBounds: Pick<WorkArea, 'width' | 'height'>,
  workArea: Pick<WorkArea, 'width' | 'height'>,
): WindowSize {
  return constrainWindowSizeToWorkArea(
    {
      width: ratio.width * displayBounds.width,
      height: ratio.height * displayBounds.height,
    },
    workArea,
  );
}

export function getContentScaleRatio(
  zoomFactor: number,
  displayBounds: Pick<WorkArea, 'width' | 'height'>,
): number {
  if (!Number.isFinite(zoomFactor) || zoomFactor <= 0) {
    return 1 / Math.max(1, displayBounds.width);
  }
  return zoomFactor / Math.max(1, displayBounds.width);
}

export function getContentZoomFactor(
  contentScaleRatio: number,
  displayBounds: Pick<WorkArea, 'width' | 'height'>,
  availableWindowSize?: Pick<WindowSize, 'width'>,
): number {
  if (!Number.isFinite(contentScaleRatio) || contentScaleRatio <= 0) {
    return 1;
  }
  const displayZoomFactor = contentScaleRatio * Math.max(1, displayBounds.width);
  // Window size is only a down-scaling cap. A larger user window never enlarges
  // content beyond the display-derived ratio, while a narrow window still fits.
  const windowFitZoomFactor = availableWindowSize
    ? availableWindowSize.width / DEFAULT_WINDOW_SIZE.width
    : Number.POSITIVE_INFINITY;
  return Math.max(0.01, Math.min(displayZoomFactor, windowFitZoomFactor));
}

function isFiniteWindowSize(size: WindowSize | null | undefined): size is WindowSize {
  return Boolean(
    size &&
      Number.isFinite(size.width) &&
      Number.isFinite(size.height) &&
      size.width > 0 &&
      size.height > 0,
  );
}

// Display bounds are already in DIP. Only legacy sizes need a work-area scale basis.
export function resolveWindowLayout(
  settings: SavedLayout,
  { bounds, workArea }: DisplayLayout,
): { layout: WindowLayout; needsMigration: boolean } {
  const { windowSizeRatio, contentScaleRatio, windowScaleBasis, windowSize } = settings;
  const validSize =
    isFiniteWindowSize(windowSizeRatio) &&
    windowSizeRatio.width <= 1 &&
    windowSizeRatio.height <= 1;
  const validScale =
    typeof contentScaleRatio === 'number' &&
    Number.isFinite(contentScaleRatio) &&
    contentScaleRatio > 0;
  const basis = isFiniteWindowSize(windowScaleBasis) ? windowScaleBasis : null;
  const legacySize = windowSize ?? DEFAULT_WINDOW_SIZE;

  return {
    layout: {
      windowSizeRatio: validSize
        ? windowSizeRatio
        : getWindowSizeRatio(
            basis
              ? getLegacyDisplayAwareWindowSize(legacySize, basis, workArea)
              : normalizeWindowSizeToWorkArea(legacySize, workArea),
            bounds,
          ),
      contentScaleRatio: validScale
        ? contentScaleRatio
        : getContentScaleRatio(basis ? getLegacyDisplayScaleFactor(basis, workArea) : 1, bounds),
    },
    needsMigration:
      !validSize || !validScale || windowSize !== undefined || windowScaleBasis !== undefined,
  };
}

export function getLayoutForDisplay(layout: WindowLayout, { bounds, workArea }: DisplayLayout) {
  const size = getWindowSizeFromRatio(layout.windowSizeRatio, bounds, workArea);
  return { size, zoomFactor: getContentZoomFactor(layout.contentScaleRatio, bounds, size) };
}

export function normalizeWindowSizeToWorkArea(
  size: WindowSize | null | undefined,
  workArea: Pick<WorkArea, 'width' | 'height'>,
): WindowSize {
  const constrainedSize = constrainWindowSizeToWorkArea(
    isFiniteWindowSize(size) ? size : DEFAULT_WINDOW_SIZE,
    workArea,
  );

  return constrainedSize;
}

export function getCenteredWindowBounds(size: WindowSize, workArea: WorkArea): WorkArea {
  const constrainedSize = normalizeWindowSizeToWorkArea(size, workArea);

  return {
    x: Math.round(workArea.x + (workArea.width - constrainedSize.width) / 2),
    y: Math.round(workArea.y + (workArea.height - constrainedSize.height) / 2),
    width: constrainedSize.width,
    height: constrainedSize.height,
  };
}

export function getCenteredWindowPosition(
  size: WindowSize,
  workArea: Pick<WorkArea, 'x' | 'y' | 'width' | 'height'>,
): Pick<WorkArea, 'x' | 'y'> {
  return {
    x: Math.round(workArea.x + (workArea.width - size.width) / 2),
    y: Math.round(workArea.y + (workArea.height - size.height) / 2),
  };
}
