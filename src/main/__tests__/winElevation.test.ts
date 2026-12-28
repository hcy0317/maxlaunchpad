import { execFile } from 'child_process';
import path from 'path';

import {
  getProcessElevationState,
  isProcessElevated,
  parseWhoamiGroupsElevated,
  parseWhoamiGroupsElevation,
  prewarmWindowsElevationCheck,
  resetElevationCache,
} from '../launcher/winElevation';
import log from '../logger';

jest.mock('child_process', () => ({ execFile: jest.fn() }));
jest.mock('../logger', () => ({ warn: jest.fn() }));

const platform = process.platform;
const exec = execFile as unknown as jest.Mock;

beforeEach(() => {
  Object.defineProperty(process, 'platform', { value: 'win32' });
  resetElevationCache();
  exec.mockReset();
  jest.clearAllMocks();
});

afterEach(() => {
  Object.defineProperty(process, 'platform', { value: platform });
});

it.each([
  ['强制标签\\高强制级别 S-1-16-12288', 'elevated'],
  ['System Mandatory Level S-1-16-16384\r\n', 'elevated'],
  ['Protected Process S-1-16-20480', 'elevated'],
  ['S-1-16-8192 S-1-5-32-544', 'standard'],
  ['MediumPlus S-1-16-8448', 'standard'],
  ['S-1-16-12289', 'unknown'],
  ['S-1-16-122880 XS-1-16-16384', 'unknown'],
  ['S-1-5-32-544', 'unknown'],
  ['', 'unknown'],
])('detects integrity levels from %s', (text, expected) => {
  expect(parseWhoamiGroupsElevation(text)).toBe(expected);
  expect(parseWhoamiGroupsElevated(text)).toBe(expected === 'elevated');
});

it.each([
  ['S-1-16-12288', 'elevated'],
  ['S-1-16-8192', 'standard'],
])('shares prewarm and caches %s', async (sid, state) => {
  prewarmWindowsElevationCheck();
  const pending = getProcessElevationState();
  expect(getProcessElevationState()).toBe(pending);
  expect(exec).toHaveBeenCalledWith(
    path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'whoami.exe'),
    ['/groups'],
    { windowsHide: true, timeout: 5000, encoding: 'utf8', maxBuffer: 1024 * 1024 },
    expect.any(Function),
  );
  exec.mock.calls[0][3](null, sid);
  await expect(pending).resolves.toBe(state);
  expect(getProcessElevationState()).toBe(pending);
  await expect(isProcessElevated()).resolves.toBe(state === 'elevated');
  expect(exec).toHaveBeenCalledTimes(1);
});

it.each([
  [new Error('timeout'), ''],
  [new Error('ENOENT'), ''],
  [null, 'S-1-5-32-544'],
  [null, 'S-1-16-122880'],
])('warns and retries unknown status (%s, %s)', async (error, output) => {
  const pending = getProcessElevationState();
  exec.mock.calls[0][3](error, output);
  await expect(pending).resolves.toBe('unknown');
  expect(log.warn).toHaveBeenCalledTimes(1);
  const retry = getProcessElevationState();
  expect(exec).toHaveBeenCalledTimes(2);
  exec.mock.calls[1][3](null, 'S-1-16-12288');
  await expect(retry).resolves.toBe('elevated');
  expect(getProcessElevationState()).toBe(retry);
});

it('does not run whoami on other platforms', async () => {
  Object.defineProperty(process, 'platform', { value: 'linux' });
  const pending = getProcessElevationState();
  await expect(pending).resolves.toBe('standard');
  expect(getProcessElevationState()).toBe(pending);
  expect(exec).not.toHaveBeenCalled();
});
