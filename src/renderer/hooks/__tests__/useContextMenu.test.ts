import { act, renderHook } from '@testing-library/react';

import { AppStateProvider } from '../../state/store';
import { useContextMenu } from '../useContextMenu';

it('releases menu actions when the window hides and reuses the closed state', () => {
  const onWindowHidden = jest.fn().mockReturnValue(jest.fn());
  window.electronAPI = { ...window.electronAPI, onWindowHidden };
  const { result } = renderHook(useContextMenu, { wrapper: AppStateProvider });
  const closed = result.current.menuState;
  act(() => {
    result.current.openTabContextMenu(new MouseEvent('contextmenu'), '2');
  });
  expect(result.current.menuState.isOpen).toBe(true);
  expect(result.current.menuState.items).toHaveLength(1);
  const hide = onWindowHidden.mock.calls[0][0];
  act(() => hide());
  expect(result.current.menuState).toBe(closed);
  act(() => hide());
  expect(result.current.menuState).toBe(closed);
});
