import { createAvatar } from '@dicebear/core';
import { act, render, renderHook, waitFor } from '@testing-library/react';

import { DEFAULT_FOLDER_ICON_URL } from '../../../shared/constants';
import type { KeyConfig } from '../../../shared/types';
import { KeyButton } from '../../components/keyboard/KeyButton';
import { AppStateProvider } from '../../state/store';
import { useIcon } from '../useIcon';

jest.mock('@dicebear/collection', () => ({ initials: {} }));
jest.mock('@dicebear/core', () => ({
  createAvatar: jest.fn(() => ({ toDataUri: () => 'data:image/svg+xml,fallback' })),
}));

const mockGetIcon = jest.fn();

function localKey(filePath: string): KeyConfig {
  return { tabId: '1', id: 'Q', label: 'Demo', filePath };
}

describe('useIcon', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetIcon.mockReset();
    window.electronAPI = {
      ...window.electronAPI,
      getIcon: mockGetIcon,
    };
  });

  it('uses inline data URL icons without requesting a local file icon', async () => {
    const folderKey: KeyConfig = {
      tabId: '1',
      id: 'Q',
      label: 'Projects',
      filePath: 'C:\\Users\\test\\Projects',
      iconPath: DEFAULT_FOLDER_ICON_URL,
    };

    const { result } = renderHook(() => useIcon(folderKey));

    await waitFor(() => {
      expect(result.current).toBe(DEFAULT_FOLDER_ICON_URL);
    });
    expect(mockGetIcon).not.toHaveBeenCalled();
  });

  it('loads only visible, populated buttons and retains an already displayed icon for the fade', async () => {
    const key = localKey('visible.exe');
    mockGetIcon.mockResolvedValue({ dataUrl: 'data:image/png;base64,abc' });
    const button = (keyConfig: KeyConfig, hideIcon: boolean, isHidden: boolean) => (
      <AppStateProvider>
        <KeyButton
          tabId={keyConfig.tabId}
          keyId={keyConfig.id}
          keyConfig={keyConfig}
          hideIcon={hideIcon}
          isHidden={isHidden}
          onClick={jest.fn()}
          onContextMenu={jest.fn()}
        />
      </AppStateProvider>
    );
    const { container, rerender } = render(button(key, true, false));
    rerender(button(key, false, true));
    rerender(button(localKey(''), false, false));
    expect(mockGetIcon).not.toHaveBeenCalled();
    expect(container.querySelector('img')).toBeNull();

    rerender(button(key, false, false));
    await waitFor(() => expect(container.querySelector('img')).toBeInTheDocument());
    rerender(button(key, true, false));
    expect(container.querySelector('.key-btn-icon-slot')).toHaveClass('content-hidden');
    expect(mockGetIcon).toHaveBeenCalledTimes(1);
  });

  it('shares pending work across StrictMode, cloned configs and unmounts, then serves memory hits', async () => {
    const key = localKey('shared.exe');
    let resolve!: (result: { dataUrl: string }) => void;
    mockGetIcon.mockReturnValue(new Promise((done) => (resolve = done)));

    const first = renderHook(() => useIcon(key), { reactStrictMode: true });
    const second = renderHook(() => useIcon({ ...key, label: 'Another label', id: 'W' }));
    first.unmount();
    second.rerender();
    expect(mockGetIcon).toHaveBeenCalledTimes(1);

    await act(async () => resolve({ dataUrl: 'data:image/png;base64,shared' }));
    expect(second.result.current).toBe('data:image/png;base64,shared');
    second.unmount();
    const warm = renderHook(() => useIcon(key));
    expect(warm.result.current).toBe('data:image/png;base64,shared');
    expect(mockGetIcon).toHaveBeenCalledTimes(1);
  });

  it('distinguishes arguments and ignores a stale completion after the key changes', async () => {
    const key = localKey('explorer.exe');
    let resolveOld!: (result: { dataUrl: string }) => void;
    mockGetIcon
      .mockReturnValueOnce(new Promise((done) => (resolveOld = done)))
      .mockResolvedValueOnce({ dataUrl: 'new' });

    const { result, rerender } = renderHook((args) => useIcon({ ...key, arguments: args }), {
      initialProps: 'shell:AppsFolder\\Package!First',
    });
    rerender('shell:AppsFolder\\Package!Second');
    await waitFor(() => expect(result.current).toBe('new'));
    await act(async () => resolveOld({ dataUrl: 'old' }));
    expect(result.current).toBe('new');
    expect(mockGetIcon).toHaveBeenCalledTimes(2);
  });

  it.each(['null', 'reject'])(
    'retries an abandoned %s result on the next visit',
    async (failure) => {
      const key = localKey(`abandoned-${failure}.exe`);
      let fail!: () => void;
      mockGetIcon
        .mockImplementationOnce(
          () =>
            new Promise((resolve, reject) => {
              fail = () => (failure === 'null' ? resolve({ dataUrl: null }) : reject(new Error()));
            }),
        )
        .mockResolvedValueOnce({ dataUrl: 'recovered' });
      const first = renderHook(() => useIcon(key));
      first.unmount();
      await act(async () => fail());
      expect(createAvatar).not.toHaveBeenCalled();
      const next = renderHook(() => useIcon(key));
      await waitFor(() => expect(next.result.current).toBe('recovered'));
      expect(mockGetIcon).toHaveBeenCalledTimes(2);
    },
  );

  it('keeps successful responses even when the last subscriber has left', async () => {
    const key = localKey('abandoned-success.exe');
    let finish!: () => void;
    mockGetIcon.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = () => resolve({ dataUrl: 'cached' });
      }),
    );
    const first = renderHook(() => useIcon(key));
    first.unmount();
    await act(async () => finish());
    const next = renderHook(() => useIcon(key));
    expect(next.result.current).toBe('cached');
    expect(mockGetIcon).toHaveBeenCalledTimes(1);
  });

  it('switches between ready sources in one render and fades only the current source', async () => {
    const a = localKey('warm-a.exe');
    const b = localKey('warm-b.exe');
    const direct = localKey('data:image/png;base64,fixture');
    mockGetIcon.mockImplementation(async (key: KeyConfig) => ({ dataUrl: key.filePath }));
    const renders = jest.fn();
    const { result, rerender } = renderHook(
      ({ key, enabled }) => {
        renders();
        return useIcon(key, enabled);
      },
      { initialProps: { key: a, enabled: true } },
    );
    await waitFor(() => expect(result.current).toBe(a.filePath));
    rerender({ key: b, enabled: true });
    await waitFor(() => expect(result.current).toBe(b.filePath));

    renders.mockClear();
    rerender({ key: a, enabled: true });
    expect(result.current).toBe(a.filePath);
    rerender({ key: direct, enabled: true });
    expect(result.current).toBe(direct.filePath);
    expect(renders).toHaveBeenCalledTimes(2);
    rerender({ key: direct, enabled: false });
    expect(result.current).toBe(direct.filePath);
    rerender({ key: b, enabled: false });
    expect(result.current).toBeNull();
    expect(mockGetIcon).toHaveBeenCalledTimes(2);
  });

  it('generates one shared fallback on a rejected IPC request', async () => {
    const key = localKey('missing.exe');
    mockGetIcon.mockRejectedValue(new Error('Not available'));
    const first = renderHook(() => useIcon(key));
    const second = renderHook(() => useIcon({ ...key }));

    await waitFor(() => expect(first.result.current).toBe('data:image/svg+xml,fallback'));
    expect(second.result.current).toBe(first.result.current);
    expect(mockGetIcon).toHaveBeenCalledTimes(1);
    expect(createAvatar).toHaveBeenCalledTimes(1);
    first.unmount();
    second.unmount();
    const cached = renderHook(() => useIcon(key));
    expect(cached.result.current).toBe('data:image/svg+xml,fallback');
    expect(mockGetIcon).toHaveBeenCalledTimes(1);
  });
});
