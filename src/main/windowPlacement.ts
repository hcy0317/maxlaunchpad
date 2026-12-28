import type { Display, Rectangle } from 'electron';
import { screen } from 'electron';

import type { WindowSize } from '../shared/types';
import { getCenteredWindowBounds } from '../shared/windowBehavior';
import { IS_WINDOWS } from './platform';
import { measureShowCall } from './showDiagnostics';

function projectNativeBounds(target: Rectangle, traceId?: string): Rectangle {
  // A null window makes Electron convert against the destination screen.
  const pixels = measureShowCall(traceId, 'position.screen.dipToScreenRect', () =>
    screen.dipToScreenRect(null, target),
  );
  return measureShowCall(traceId, 'position.screen.screenToDipRect', () =>
    screen.screenToDipRect(null, pixels),
  );
}

function sameBounds(a: Rectangle, b: Rectangle): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

// Null means the existing window already represents this layout. Compare with
// the actual DIP round trip instead of imposing a tolerance on user movement.
export function getWindowBoundsUpdate(
  current: Rectangle,
  display: Display,
  size: WindowSize,
  centered: boolean,
  traceId?: string,
): Rectangle | null {
  const target = centered
    ? getCenteredWindowBounds(size, display.workArea)
    : { ...current, ...size };
  if (sameBounds(current, target)) return null;
  if (!IS_WINDOWS || Number.isInteger(display.scaleFactor)) return target;

  let projected = projectNativeBounds(target, traceId);
  if (!centered && (projected.x !== current.x || projected.y !== current.y)) {
    // Reusing a rounded origin as setBounds input can move an unlocked window
    // by a DIP on every resize. Offset only the axes we can reproduce exactly.
    const adjusted = {
      ...target,
      x: target.x + (current.x - projected.x),
      y: target.y + (current.y - projected.y),
    };
    const corrected = projectNativeBounds(adjusted, traceId);
    if (corrected.x === current.x) {
      target.x = adjusted.x;
      projected = { ...projected, x: corrected.x, width: corrected.width };
    }
    if (corrected.y === current.y) {
      target.y = adjusted.y;
      projected = { ...projected, y: corrected.y, height: corrected.height };
    }
  }
  return sameBounds(current, projected) ? null : target;
}
