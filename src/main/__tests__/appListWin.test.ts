import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setImmediate } from 'node:timers/promises';

import { waitFor } from '@testing-library/react';

const mockPowerShell = jest.fn();
const mockWarn = jest.fn();
let mockCacheDir: string;

jest.mock('../utils/powershell', () => ({ runPowerShell: mockPowerShell }));
jest.mock('../platform', () => ({ IS_WINDOWS: true }));
jest.mock('../logger', () => ({ warn: mockWarn }));
jest.mock('../paths', () => ({ CACHE_DIR_PATH: mockCacheDir }));

const cached = [{ label: 'Old', filePath: 'old.exe' }];
const fresh = [{ label: 'Test', filePath: 'shell:AppsFolder\\Family!Test' }];
const success = JSON.stringify([
  { Name: 'Skip desktop shortcut', AppID: 'Desktop.App' },
  { Name: 'Test', AppID: 'Family!Test' },
]);

describe('Windows installed application scan', () => {
  let file: string;

  beforeEach(() => {
    jest.resetModules();
    jest.resetAllMocks();
    mockCacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'maxlaunchpad-app-list-'));
    file = path.join(mockCacheDir, 'installed-apps.json');
    mockPowerShell.mockResolvedValue(success);
  });

  afterEach(() => fs.rmSync(mockCacheDir, { recursive: true, force: true, maxRetries: 3 }));

  it.each([null, '{'])('keeps the last good list when a refresh returns %p', async (output) => {
    fs.writeFileSync(file, JSON.stringify(cached));
    mockPowerShell.mockResolvedValueOnce(output);
    const { listInstalledApps } = await import('../appList');
    await expect(listInstalledApps()).resolves.toEqual(cached);
    await setImmediate();
    expect(mockWarn).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual(cached);

    await expect(listInstalledApps()).resolves.toEqual(cached);
    await waitFor(() => expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual(fresh));
    expect(mockPowerShell).toHaveBeenCalledTimes(2);
  });

  it('rejects a failed cold scan without caching it and permits a retry', async () => {
    mockPowerShell.mockResolvedValueOnce(null);
    const { listInstalledApps } = await import('../appList');
    await expect(listInstalledApps()).rejects.toThrow('Get-StartApps');
    expect(fs.existsSync(file)).toBe(false);
    await expect(listInstalledApps()).resolves.toEqual(fresh);
    await waitFor(() => expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual(fresh));
    expect(mockPowerShell).toHaveBeenCalledTimes(2);
  });

  it.each(['', '[]'])(
    'allows a successful empty result %p to clear a stale list',
    async (output) => {
      fs.writeFileSync(file, JSON.stringify(cached));
      mockPowerShell.mockResolvedValueOnce(output);
      const { listInstalledApps } = await import('../appList');
      await expect(listInstalledApps()).resolves.toEqual(cached);
      await waitFor(() => expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual([]));
      expect(mockWarn).not.toHaveBeenCalled();
    },
  );
});
