import { spawn } from 'child_process';
import { EventEmitter } from 'events';

import type { KeyConfig } from '../../shared/types';
import { launch } from '../launcher/win';
import {
  DeelevateCancelledError,
  DeelevateError,
  launchDeelevated,
} from '../launcher/winDeelevate';
import { getProcessElevationState } from '../launcher/winElevation';
import log from '../logger';

jest.mock('child_process', () => ({ ...jest.requireActual('child_process'), spawn: jest.fn() }));
jest.mock('../logger', () => ({
  debug: jest.fn(),
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
}));
jest.mock('../launcher/winElevation', () => ({ getProcessElevationState: jest.fn() }));
jest.mock('../launcher/winDeelevate', () => ({
  ...jest.requireActual('../launcher/winDeelevate'),
  launchDeelevated: jest.fn(),
}));

const key: KeyConfig = {
  tabId: '3',
  id: 'D',
  label: 'WizTree',
  filePath: 'C:\\Tools\\WizTree64.exe',
};

const spawnMock = spawn as unknown as jest.Mock;
beforeEach(() => {
  jest.resetAllMocks();
  spawnMock.mockImplementation(() => {
    const child = Object.assign(new EventEmitter(), {
      stderr: new EventEmitter(),
      unref: jest.fn(),
    });
    process.nextTick(() => child.emit('close', 0));
    return child;
  });
});

it('starts ordinary programs at normal priority when not elevated', async () => {
  jest.mocked(getProcessElevationState).mockResolvedValue('standard');
  await launch(key);
  expect(spawnMock).toHaveBeenCalledWith(
    'cmd',
    ['/c', 'start', '', '/normal', key.filePath],
    expect.any(Object),
  );
  expect(launchDeelevated).not.toHaveBeenCalled();
});

it.each(['standard', 'elevated', 'unknown'] as const)(
  'uses RunAs immediately regardless of elevation (%s)',
  async (elevated) => {
    jest.mocked(getProcessElevationState).mockResolvedValue(elevated);
    await launch({ ...key, runAsAdmin: true });
    const [command, args] = spawnMock.mock.calls[0];
    expect(command).toBe('powershell');
    expect(args.at(-1)).toMatch(/PriorityClass\s*=\s*'Normal';.*Start-Process/);
    expect(args.at(-1)).toContain('-Verb RunAs');
    expect(getProcessElevationState).not.toHaveBeenCalled();
    expect(launchDeelevated).not.toHaveBeenCalled();
  },
);

describe('ordinary launch from an elevated process', () => {
  beforeEach(() => {
    jest.mocked(getProcessElevationState).mockResolvedValue('elevated');
  });

  it('preserves quotes and internal spacing for Explorer', async () => {
    await launch({
      ...key,
      arguments: '  --file   "two words"  ',
      workingDirectory: ' C:\\Tools ',
    });
    expect(launchDeelevated).toHaveBeenCalledWith({
      filePath: key.filePath,
      arguments: '--file   "two words"',
      workingDirectory: 'C:\\Tools',
    });
    expect(spawnMock).not.toHaveBeenCalled();
  });

  it('passes UWP shell paths unchanged', async () => {
    const filePath = 'shell:AppsFolder\\Microsoft.WindowsCalculator_8wekyb3d8bbwe!App';
    await launch({ ...key, filePath, arguments: '  ', workingDirectory: ' ' });
    expect(launchDeelevated).toHaveBeenCalledWith({
      filePath,
      arguments: undefined,
      workingDirectory: undefined,
    });
    expect(spawnMock).not.toHaveBeenCalled();
  });

  it.each([new DeelevateError('no shell', 10, true), new Error('spawn failed')])(
    'warns and falls back to parsed arguments on %s',
    async (error) => {
      jest.mocked(launchDeelevated).mockRejectedValue(error);
      await launch({ ...key, arguments: '--file "two words"', workingDirectory: ' C:\\Tools ' });
      expect(log.warn).toHaveBeenCalledWith(
        expect.stringContaining('falling back'),
        expect.objectContaining({ error }),
      );
      expect(spawnMock).toHaveBeenCalledWith(
        'cmd',
        ['/c', 'start', '', '/normal', key.filePath, '--file', 'two words'],
        expect.objectContaining({ cwd: 'C:\\Tools' }),
      );
    },
  );

  it('propagates direct fallback failure', async () => {
    jest.mocked(launchDeelevated).mockRejectedValue(new DeelevateError('no shell', 10, true));
    const failure = new Error('cmd failed');
    spawnMock.mockImplementationOnce(() => {
      throw failure;
    });
    await expect(launch(key)).rejects.toBe(failure);
    expect(spawnMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ...[20, 22, 'HELPER_TERMINATED'].map((code) => new DeelevateError('failure', code, false)),
    new DeelevateCancelledError(),
    new DeelevateError('timeout', 'TIMEOUT_PHASE2', false),
  ])('rethrows without launching directly on %s', async (error) => {
    jest.mocked(launchDeelevated).mockRejectedValue(error);
    await expect(launch(key)).rejects.toBe(error);
    expect(spawnMock).not.toHaveBeenCalled();
  });
});

it.each(['unknown', 'elevated'] as const)(
  'tries Explorer for CJK shortcuts when %s',
  async (state) => {
    jest.mocked(getProcessElevationState).mockResolvedValue(state);
    const shortcut = {
      filePath: 'C:\\快捷 方式\\测试.lnk',
      arguments: '--打开 "我的 文件"',
      workingDirectory: 'C:\\工作 目录',
    };
    await launch({ ...key, ...shortcut });
    expect(launchDeelevated).toHaveBeenCalledWith(shortcut);
    expect(spawnMock).not.toHaveBeenCalled();
  },
);
