import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';

import type { InstalledApp } from '../../../../shared/types';
import i18n from '../../../i18n';
import { AppStateProvider } from '../../../state/store';
import { EditKeyModal } from '../EditKeyModal';

const apps: InstalledApp[] = [
  { label: 'Calendar', filePath: 'C:\\Tools\\calendar.exe' },
  { label: 'Calculator', filePath: 'C:\\Apps\\calc.exe' },
  { label: 'Editor', filePath: 'C:\\Edit\\edit.exe' },
];

function renderEditor() {
  render(
    <StrictMode>
      <AppStateProvider>
        <EditKeyModal keyConfig={{ tabId: '1', id: 'Q', label: 'Original', filePath: '' }} />
      </AppStateProvider>
    </StrictMode>,
  );
  return screen.getByPlaceholderText(i18n.t('modals.editKey.quickSelectPlaceholder'));
}

describe('app selection during key editing', () => {
  const listApps = jest.fn<Promise<{ apps: InstalledApp[] }>, []>();
  const scroll = jest.fn();
  const previousScroll = HTMLElement.prototype.scrollIntoView;

  beforeEach(() => {
    listApps.mockReset().mockResolvedValue({ apps });
    HTMLElement.prototype.scrollIntoView = scroll.mockClear();
    window.electronAPI = {
      ...window.electronAPI,
      listInstalledApps: listApps,
      setWindowAutoHideSuspended: jest.fn(),
    };
  });

  afterEach(() => {
    HTMLElement.prototype.scrollIntoView = previousScroll;
  });

  it('does not scan apps when only editing the label', () => {
    renderEditor();
    fireEvent.change(screen.getByDisplayValue('Original'), { target: { value: 'Edited' } });
    expect(listApps).not.toHaveBeenCalled();
  });

  it('retries an empty list on refocus without rescanning on each keystroke', async () => {
    listApps.mockResolvedValueOnce({ apps: [] });
    const input = renderEditor();
    await act(async () => fireEvent.focus(input));
    fireEvent.change(input, { target: { value: 'e' } });
    fireEvent.change(input, { target: { value: 'edi' } });
    expect(listApps).toHaveBeenCalledTimes(1);
    fireEvent.blur(input);
    await act(async () => fireEvent.focus(input));
    expect(listApps).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Editor')).toBeInTheDocument();
    expect(screen.queryByText('Calendar')).toBeNull();
    fireEvent.blur(input);
    fireEvent.focus(input);
    expect(listApps).toHaveBeenCalledTimes(2);
  });

  it('starts at the last match when navigating up from no selection', async () => {
    const input = renderEditor();
    fireEvent.focus(input);
    const last = await screen.findByText('Editor');
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(last).toHaveClass('selected');
    fireEvent.change(input, { target: { value: 'cal' } });
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(screen.getByText('Calculator')).toHaveClass('selected');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.getByDisplayValue('C:\\Apps\\calc.exe')).toBeInTheDocument();
  });

  it('shares the pending request and filters the response with the latest input', async () => {
    let complete!: (result: { apps: InstalledApp[] }) => void;
    listApps.mockReturnValueOnce(new Promise((resolve) => (complete = resolve)));
    const input = renderEditor();
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'cal' } });
    fireEvent.change(input, { target: { value: 'CALC' } });
    expect(listApps).toHaveBeenCalledTimes(1);
    await act(async () => complete({ apps }));
    expect(screen.queryByText('Calendar')).toBeNull();
    fireEvent.mouseDown(screen.getByText('Calculator'));
    expect(screen.getByDisplayValue('C:\\Apps\\calc.exe')).toBeInTheDocument();
    expect(screen.getByDisplayValue('C:\\Apps')).toBeInTheDocument();
    expect(input).toHaveValue('');
    fireEvent.focus(input);
    expect(screen.getByText('Editor')).toBeInTheDocument();
    expect(listApps).toHaveBeenCalledTimes(1);
  });

  it('keeps keyboard and mouse selection in sync through filtering, wraparound and escape', async () => {
    const input = renderEditor();
    fireEvent.focus(input);
    const first = await screen.findByText('Calendar');
    expect(first.closest('.app-picker-dropdown')).toHaveStyle({
      maxHeight: '200px',
      overflowY: 'auto',
    });
    const last = screen.getByText('Editor');
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(first).toHaveClass('selected');
    expect(scroll).toHaveBeenCalledWith({ block: 'nearest' });
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(last).toHaveClass('selected');
    expect(first).not.toHaveClass('selected');
    fireEvent.mouseEnter(screen.getByText('Calculator'));
    expect(last).not.toHaveClass('selected');
    expect(screen.getByText('Calculator')).toHaveClass('selected');
    fireEvent.change(input, { target: { value: 'cal' } });
    expect(screen.getByText('Calculator')).not.toHaveClass('selected');
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.queryByText('Calculator')).toBeNull();
    fireEvent.focus(input);
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.getByDisplayValue('C:\\Tools\\calendar.exe')).toBeInTheDocument();
  });

  it('allows another lookup after a failed request', async () => {
    listApps.mockRejectedValueOnce(new Error('Unavailable'));
    const input = renderEditor();
    await act(async () => fireEvent.focus(input));
    expect(screen.getByDisplayValue('Original')).toBeInTheDocument();
    fireEvent.change(input, { target: { value: 'edi' } });
    await waitFor(() => expect(screen.getByText('Editor')).toBeInTheDocument());
    expect(listApps).toHaveBeenCalledTimes(2);
  });

  it('reuses the DOM node of a retained middle row across filtering and clearing', async () => {
    const input = renderEditor();
    fireEvent.focus(input);
    const middleRow = await screen.findByText('Calculator');
    fireEvent.change(input, { target: { value: '  CALC  ' } });
    expect(screen.queryByText('Calendar')).toBeNull();
    expect(screen.queryByText('Editor')).toBeNull();
    expect(screen.getByText('Calculator')).toBe(middleRow);
    fireEvent.change(input, { target: { value: '' } });
    expect(screen.getByText('Calendar')).toBeInTheDocument();
    expect(screen.getByText('Editor')).toBeInTheDocument();
    expect(screen.getByText('Calculator')).toBe(middleRow);
  });

  it('selects the right row by keyboard and mouse for filtered entries sharing a path', async () => {
    const sharedPath = 'C:\\Suite\\suite.exe';
    listApps.mockResolvedValueOnce({
      apps: [
        { label: 'Alpha', filePath: 'C:\\Apps\\alpha.exe' },
        { label: 'Suite Lite', filePath: sharedPath },
        { label: 'Suite Pro', filePath: sharedPath },
      ],
    });
    const input = renderEditor();
    const labelInput = screen.getByPlaceholderText(i18n.t('modals.editKey.labelPlaceholder'));
    fireEvent.focus(input);
    await screen.findByText('Suite Lite');
    fireEvent.change(input, { target: { value: 'suite' } });
    expect(screen.queryByText('Alpha')).toBeNull();
    const liteRow = screen.getByText('Suite Lite');
    const proRow = screen.getByText('Suite Pro');
    fireEvent.mouseEnter(proRow);
    expect(proRow).toHaveClass('selected');
    expect(liteRow).not.toHaveClass('selected');
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(liteRow).toHaveClass('selected');
    expect(proRow).not.toHaveClass('selected');
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(proRow).toHaveClass('selected');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(labelInput).toHaveValue('Suite Pro');
    expect(screen.getByDisplayValue(sharedPath)).toBeInTheDocument();
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'suite' } });
    fireEvent.mouseDown(screen.getByText('Suite Lite'));
    expect(labelInput).toHaveValue('Suite Lite');
    expect(screen.getByDisplayValue(sharedPath)).toBeInTheDocument();
  });
});
