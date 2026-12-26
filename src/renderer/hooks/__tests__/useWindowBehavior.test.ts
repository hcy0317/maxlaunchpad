import { act, renderHook } from '@testing-library/react';

import { DEFAULT_HIDE_ELEMENTS } from '../../../shared/constants';
import { useWindowBehavior } from '../useWindowBehavior';

const mockDispatch = jest.fn();
const mockState = {
  settings: {
    hotkey: { modifiers: ['Alt'], key: '`' },
    menuRevealKey: 'Shift' as const,
    activeTabOnShow: 'lastUsed',
    activeProfilePath: 'profile.yaml',
    lockWindowCenter: true,
    launchOnStartup: true,
    startInTray: true,
    theme: 'dark' as const,
    customStyle: 'modern',
    windowSizeRatio: { width: 0.5, height: 0.5 },
    hideElements: { ...DEFAULT_HIDE_ELEMENTS },
  },
  ui: { isDragDropMode: false },
};

jest.mock('../../state/store', () => ({
  useAppState: () => mockState,
  useDispatch: () => mockDispatch,
}));

describe('useWindowBehavior', () => {
  it('reports handler and double-frame checkpoints, and cancels frames on cleanup', () => {
    let shown: ((id?: string) => void) | undefined;
    const frames: FrameRequestCallback[] = [];
    const raf = jest.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      frames.push(cb);
      return frames.length;
    });
    const cancel = jest.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);
    const report = jest.fn();
    const unsubscribe = jest.fn();
    window.electronAPI = {
      ...window.electronAPI,
      reportWindowShowTrace: report,
      onWindowShown: jest.fn((callback) => {
        shown = callback;
        return unsubscribe;
      }),
      onWindowSizeRatioChanged: jest.fn(() => jest.fn()),
    };
    const { unmount } = renderHook(() => useWindowBehavior());
    act(() => shown!('trace-1'));
    expect(report).toHaveBeenCalledWith('trace-1', 'rendererHandled');
    act(() => frames[0](0));
    expect(report).not.toHaveBeenCalledWith('trace-1', 'doubleRaf');
    act(() => frames[1](16));
    expect(report).toHaveBeenCalledWith('trace-1', 'doubleRaf');
    unmount();
    expect(unsubscribe).toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledWith(2);
    raf.mockRestore();
    cancel.mockRestore();
  });

  it('stores main-process window updates as display ratios', () => {
    let ratioListener: ((width: number, height: number) => void) | undefined;
    window.electronAPI = {
      ...window.electronAPI,
      onWindowShown: jest.fn().mockReturnValue(jest.fn()),
      onWindowSizeRatioChanged: jest.fn((listener) => {
        ratioListener = listener;
        return jest.fn();
      }),
    };

    renderHook(() => useWindowBehavior());
    expect(ratioListener).toBeDefined();

    act(() => {
      ratioListener!(0.625, 0.5);
    });

    expect(mockDispatch).toHaveBeenCalledWith({
      type: 'UPDATE_SETTINGS',
      settings: { windowSizeRatio: { width: 0.625, height: 0.5 } },
    });
  });
});
