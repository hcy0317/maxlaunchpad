import { act, fireEvent, render, screen } from '@testing-library/react';

import { DEFAULT_HIDE_ELEMENTS } from '../../../../shared/constants';
import type { AppSettings, KeyboardProfile, KeyConfig } from '../../../../shared/types';
import { useKeyboardNav } from '../../../hooks/useKeyboardNav';
import i18n from '../../../i18n';
import type { Action, AppState } from '../../../state/store';
import { AppStateProvider, useAppState, useDispatch } from '../../../state/store';
import { TopBar } from '../../layout/TopBar';
import { VirtualKeyboard } from '../VirtualKeyboard';

jest.mock('@dicebear/collection', () => ({ initials: {} }));
jest.mock('@dicebear/core', () => ({ createAvatar: jest.fn() }));

const settings: AppSettings = {
  hotkey: { modifiers: ['Alt'], key: '`' },
  menuRevealKey: 'Alt',
  activeTabOnShow: 'lastUsed',
  activeProfilePath: '/fixture.yaml',
  lockWindowCenter: false,
  launchOnStartup: false,
  startInTray: false,
  theme: 'system',
  language: 'en',
  customStyle: 'default',
  hideElements: { ...DEFAULT_HIDE_ELEMENTS },
};

const alpha: KeyConfig = {
  tabId: '1',
  id: 'Q',
  label: 'Alpha',
  filePath: '/apps/first',
  iconPath: 'data:image/svg+xml,icon',
};
const beta = { ...alpha, tabId: '2', label: 'Beta', filePath: '/apps/second' };
const globalKey = { ...alpha, tabId: 'F', id: 'F1', label: 'Global', filePath: '/apps/global' };

function renderKeyboard(keys: KeyConfig[] = [alpha, beta, globalKey]) {
  let state: AppState;
  let dispatch: ReturnType<typeof useDispatch>;
  const flushCurrentConfig = async () => null;
  function Harness() {
    state = useAppState();
    dispatch = useDispatch();
    useKeyboardNav();
    if (state.ui.isLoading) return null;
    return (
      <>
        <TopBar flushCurrentConfig={flushCurrentConfig} />
        <VirtualKeyboard />
      </>
    );
  }
  const { container, unmount } = render(
    <AppStateProvider>
      <Harness />
    </AppStateProvider>,
  );
  function send(action: Action) {
    act(() => dispatch(action));
  }
  const profile: KeyboardProfile = {
    tabs: [
      { id: '1', label: 'One' },
      { id: '2', label: 'Two' },
    ],
    keys,
  };
  send({ type: 'SET_CONFIG', settings, profile });
  return {
    send,
    unmount,
    snapshot: () => state,
    key: (id: string) => container.querySelector<HTMLButtonElement>(`[data-key-id="${id}"]`)!,
    tab: (id: string) =>
      container.querySelector<HTMLButtonElement>(`.num-key-btn[data-tab-id="${id}"]`)!,
    search: (value: string) => fireEvent.change(screen.getByRole('textbox'), { target: { value } }),
  };
}

describe('VirtualKeyboard', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
    window.electronAPI = {
      ...window.electronAPI,
      launchProgram: jest.fn().mockResolvedValue(undefined),
      hideWindow: jest.fn().mockResolvedValue(undefined),
    };
  });

  it('edits the configured or empty position on the active tab and the global row', () => {
    const { key, tab, snapshot } = renderKeyboard();
    fireEvent.click(tab('2'));
    fireEvent.doubleClick(key('Q'));
    expect(snapshot().ui.modal).toEqual({ type: 'editKey', key: beta });
    fireEvent.doubleClick(key('W'));
    expect(snapshot().ui.modal).toEqual({
      type: 'editKey',
      key: { tabId: '2', id: 'W', label: '', filePath: '' },
    });
    fireEvent.doubleClick(key('F1'));
    expect(snapshot().ui.modal).toEqual({ type: 'editKey', key: globalKey });
    expect(window.electronAPI.launchProgram).not.toHaveBeenCalled();
  });

  it('keeps search results across navigation without scanning unrelated tabs again', () => {
    const readDescription = jest.fn(() => 'Needle');
    const remote = Object.defineProperty({ ...alpha, tabId: '0' }, 'description', {
      get: readDescription,
    });
    const { key, tab, search, send } = renderKeyboard([alpha, beta, remote]);
    search('NEEDLE');
    expect(key('Q')).toHaveClass('hidden');
    expect(tab('0')).not.toHaveClass('hidden');
    expect(tab('2')).toHaveClass('hidden');
    expect(readDescription).toHaveBeenCalled();
    readDescription.mockClear();
    send({ type: 'OPEN_ABOUT_MODAL' });
    send({ type: 'CLOSE_MODAL' });
    fireEvent.keyDown(window, { key: '2' });
    expect(tab('2')).toHaveClass('selected');
    expect(readDescription).not.toHaveBeenCalled();
    send({ type: 'UPDATE_KEY', key: { ...beta, label: 'Needle' } });
    expect(key('Q')).not.toHaveClass('hidden');
    expect(tab('2')).not.toHaveClass('hidden');
    search('  ');
    expect(key('W')).not.toHaveClass('hidden');
    expect(tab('1')).not.toHaveClass('hidden');
  });

  it('keeps the search input live while the menu is hidden and temporarily revealed', () => {
    const { key, search, send } = renderKeyboard();
    send({
      type: 'UPDATE_SETTINGS',
      settings: { hideElements: { ...DEFAULT_HIDE_ELEMENTS, menu: true } },
    });
    const menu = screen.getByText('File').parentElement;
    const input = screen.getByRole('textbox');
    expect(menu).toHaveAttribute('aria-hidden', 'true');
    search('beta');
    expect(input).toHaveValue('beta');
    expect(key('Q')).toHaveClass('hidden');
    fireEvent.keyDown(input, { key: 'Alt' });
    expect(menu).toHaveAttribute('aria-hidden', 'false');
    fireEvent.keyUp(input, { key: 'Alt' });
    expect(menu).toHaveAttribute('aria-hidden', 'true');
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(input).toHaveValue('');
    expect(key('Q')).not.toHaveClass('hidden');
  });

  it('finds any duplicate at a position, but displays and launches the first binding', async () => {
    const duplicate = { ...alpha, label: 'Another', filePath: '/duplicate' };
    const { key, search, send } = renderKeyboard([alpha, duplicate]);
    search('another');
    expect(key('Q')).not.toHaveClass('hidden');
    expect(key('Q')).toHaveTextContent('Alpha');
    await act(async () => {
      fireEvent.click(key('Q'));
      fireEvent.keyDown(window, { key: 'q' });
    });
    expect(window.electronAPI.launchProgram).toHaveBeenNthCalledWith(1, alpha);
    expect(window.electronAPI.launchProgram).toHaveBeenNthCalledWith(2, alpha);
    expect(window.electronAPI.hideWindow).toHaveBeenCalledTimes(2);

    send({ type: 'SET_DRAG_DROP_MODE', enabled: true });
    send({ type: 'UPDATE_KEY', key: { ...alpha, filePath: '/changed' } });
    await act(async () => {
      fireEvent.click(key('Q'));
    });
    expect(window.electronAPI.launchProgram).toHaveBeenLastCalledWith({
      ...alpha,
      filePath: '/changed',
    });
    expect(window.electronAPI.hideWindow).toHaveBeenCalledTimes(2);
  });

  it('filters all searchable fields, keeping global keys independent of tab visibility', () => {
    const { key, tab, search } = renderKeyboard([
      { ...alpha, arguments: '--mode=fast', workingDirectory: '/work', description: '示例' },
      globalKey,
    ]);
    for (const query of ['aLPha', 'first', 'FAST', 'Work', '示例', 'q']) {
      search(query);
      expect(key('Q')).not.toHaveClass('hidden');
      expect(tab('1')).not.toHaveClass('hidden');
      expect(key('F1')).toHaveClass('hidden');
    }
    search('global');
    expect(key('F1')).not.toHaveClass('hidden');
    expect(tab('1')).toHaveClass('hidden');
    search('missing');
    expect(key('F1')).toHaveClass('hidden');
    expect(key('Q')).toHaveClass('hidden');
  });

  it('uses the current clipboard and menu language after a tab switch', async () => {
    const { key, tab, snapshot } = renderKeyboard();
    await act(async () => {
      fireEvent.contextMenu(key('Q'));
    });
    fireEvent.click(screen.getByText('Copy'));
    fireEvent.click(tab('2'));
    await act(async () => {
      await i18n.changeLanguage('zh-CN');
    });
    await act(async () => {
      fireEvent.contextMenu(key('W'));
    });
    fireEvent.click(screen.getByText(i18n.t('contextMenu.paste')));
    expect(key('W')).toHaveTextContent('Alpha');
    expect(snapshot().profile?.keys).toContainEqual({ ...alpha, tabId: '2', id: 'W' });
    await act(async () => {
      fireEvent.contextMenu(tab('2'));
    });
    fireEvent.click(screen.getByText(i18n.t('contextMenu.edit')));
    expect(snapshot().ui.modal).toEqual({ type: 'editTab', tabId: '2' });
  });

  it('shows empty positions in drag mode but still honors row and search filters', () => {
    const { key, search, send } = renderKeyboard();
    send({
      type: 'UPDATE_SETTINGS',
      settings: { hideElements: { ...DEFAULT_HIDE_ELEMENTS, emptyButtons: true, rowF: true } },
    });
    expect(key('W')).toHaveClass('hidden');
    send({ type: 'SET_DRAG_DROP_MODE', enabled: true });
    expect(key('W')).not.toHaveClass('hidden');
    expect(key('F1')).toBeNull();
    search('alpha');
    expect(key('W')).toHaveClass('hidden');
    expect(key('Q')).not.toHaveClass('hidden');
  });

  describe('long-press moves', () => {
    const previous = Object.getOwnPropertyDescriptor(document, 'elementFromPoint');
    let target: HTMLElement | null;
    beforeEach(() => {
      jest.useFakeTimers();
      target = null;
      Object.defineProperty(document, 'elementFromPoint', {
        configurable: true,
        value: () => target,
      });
    });

    afterEach(() => {
      if (previous) Object.defineProperty(document, 'elementFromPoint', previous);
      else Reflect.deleteProperty(document, 'elementFromPoint');
      jest.useRealTimers();
    });

    function start(source: HTMLElement, destination: HTMLElement) {
      target = destination;
      fireEvent.pointerDown(source, { button: 0 });
      act(() => {
        jest.advanceTimersByTime(200);
      });
      fireEvent.pointerMove(document);
    }

    function move(source: HTMLElement, destination: HTMLElement) {
      start(source, destination);
      fireEvent.pointerUp(document);
      fireEvent.click(source);
    }

    it('moves a key and its tab without triggering an extra click', () => {
      const { key, tab } = renderKeyboard();
      move(key('Q'), key('W'));
      expect(key('W')).toHaveTextContent('Alpha');
      expect(key('Q')).not.toHaveTextContent('Alpha');
      move(tab('1'), tab('2'));
      expect(tab('2')).toHaveClass('selected');
      expect(tab('2')).toHaveTextContent('One');
      expect(key('W')).toHaveAttribute('data-tab-id', '2');
      expect(key('W')).toHaveTextContent('Alpha');
      expect(window.electronAPI.launchProgram).not.toHaveBeenCalled();
    });

    it('does not move onto hidden keys, hidden tabs or the source itself', () => {
      const { key, tab, search, snapshot } = renderKeyboard();
      const original = snapshot().profile;
      search('alpha');
      move(key('Q'), key('W'));
      move(tab('1'), tab('2'));
      move(key('Q'), key('Q'));
      move(tab('1'), tab('1'));
      expect(snapshot().profile).toBe(original);
      expect(window.electronAPI.launchProgram).not.toHaveBeenCalled();
    });

    it('starts at 200 ms within the 8 px tolerance and ignores a second pointer', () => {
      const { key } = renderKeyboard();
      const source = key('Q');
      target = key('W');
      function pointer(element: HTMLElement | Document, type: string, x: number, id = 1) {
        const event = new MouseEvent(type, { bubbles: true, clientX: x });
        Object.defineProperty(event, 'pointerId', { value: id });
        fireEvent(element, event);
      }
      pointer(source, 'pointerdown', 0);
      pointer(document, 'pointermove', 8);
      act(() => {
        jest.advanceTimersByTime(199);
      });
      expect(source).not.toHaveClass('move-source');
      act(() => {
        jest.advanceTimersByTime(1);
      });
      expect(source).toHaveClass('move-source');
      pointer(document, 'pointerup', 8, 2);
      expect(source).toHaveClass('move-source');
      pointer(document, 'pointerup', 8);
      expect(key('W')).toHaveTextContent('Alpha');

      pointer(key('W'), 'pointerdown', 0);
      pointer(document, 'pointermove', 9);
      act(() => {
        jest.advanceTimersByTime(200);
      });
      expect(key('W')).not.toHaveClass('move-source');
      pointer(document, 'pointerup', 9);
      fireEvent.click(key('W'));
      expect(window.electronAPI.launchProgram).not.toHaveBeenCalled();
    });

    it('clears move feedback and allows the next click after pointer cancellation', () => {
      const { tab, snapshot } = renderKeyboard();
      start(tab('2'), tab('1'));
      expect(tab('2')).toHaveClass('tab-move-source');
      expect(tab('1')).toHaveClass('tab-move-target');
      fireEvent.pointerCancel(document);
      expect(tab('2')).not.toHaveClass('tab-move-source');
      expect(tab('1')).not.toHaveClass('tab-move-target');
      expect(document.body).not.toHaveClass('tab-move-active');
      fireEvent.pointerDown(tab('2'), { button: 0 });
      fireEvent.pointerUp(document);
      fireEvent.click(tab('2'));
      expect(snapshot().ui.activeTabId).toBe('2');
      expect(tab('2')).toHaveTextContent('Two');
    });

    it('releases pending timers, move targets and document handlers when unmounted', () => {
      const pending = renderKeyboard();
      fireEvent.pointerDown(pending.key('Q'), { button: 0 });
      pending.unmount();
      act(() => {
        jest.advanceTimersByTime(200);
      });
      expect(document.body).not.toHaveClass('key-move-active');

      const active = renderKeyboard();
      const destination = active.key('W');
      start(active.key('Q'), destination);
      expect(destination).toHaveClass('move-target');
      expect(document.body).toHaveClass('key-move-active');
      active.unmount();
      expect(destination).not.toHaveClass('move-target');
      expect(document.body).not.toHaveClass('key-move-active');
      fireEvent.pointerMove(document);
      expect(destination).not.toHaveClass('move-target');
    });
  });
});
