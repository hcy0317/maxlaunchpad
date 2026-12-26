import { EventEmitter } from 'events';

import type { KeyConfig } from '../../shared/types';

const spawnMock = jest.fn();

jest.mock('child_process', () => ({ ...jest.requireActual('child_process'), spawn: spawnMock }));
jest.mock('../logger', () => ({ debug: jest.fn(), info: jest.fn(), error: jest.fn() }));

const key: KeyConfig = {
  tabId: '3',
  id: 'D',
  label: 'WizTree',
  filePath: 'C:\\Tools\\WizTree64.exe',
};

describe('Windows program launching', () => {
  let child: EventEmitter & { stderr: EventEmitter; unref: jest.Mock };

  beforeEach(() => {
    spawnMock.mockReset();
    child = Object.assign(new EventEmitter(), { stderr: new EventEmitter(), unref: jest.fn() });
    spawnMock.mockReturnValue(child);
  });

  it('starts ordinary programs at normal priority even when the launcher is backgrounded', async () => {
    const { launch } = await import('../launcher/win');
    const launched = launch(key);
    child.emit('close', 0);
    await launched;

    expect(spawnMock).toHaveBeenCalledWith(
      'cmd',
      ['/c', 'start', '', '/normal', key.filePath],
      expect.any(Object),
    );
  });

  it('restores normal priority before starting an elevated program', async () => {
    const { launch } = await import('../launcher/win');
    const launched = launch({ ...key, runAsAdmin: true });
    const [command, args] = spawnMock.mock.calls[0];
    child.emit('close', 0);
    await launched;

    expect(command).toBe('powershell');
    expect(args.at(-1)).toMatch(/PriorityClass\s*=\s*'Normal';.*Start-Process/);
    expect(args.at(-1)).toContain('-Verb RunAs');
  });
});
