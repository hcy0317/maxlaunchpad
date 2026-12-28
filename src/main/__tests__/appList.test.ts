import path from 'node:path';
import { setImmediate } from 'node:timers/promises';

import type { InstalledApp } from '../../shared/types';

const mockRead = jest.fn();
const mockWrite = jest.fn();
const mockMkdir = jest.fn();
const mockScan = jest.fn();
const mockWarn = jest.fn();

jest.mock('fs/promises', () => ({
  readFile: mockRead,
  writeFile: mockWrite,
  mkdir: mockMkdir,
}));
jest.mock('../paths', () => ({ CACHE_DIR_PATH: 'test-cache' }));
jest.mock('../platform', () => ({ IS_WINDOWS: true }));
jest.mock('../appList/win', () => ({ listWindowsApps: mockScan }));
jest.mock('../logger', () => ({ warn: mockWarn }));

const oldApps = [{ label: 'Old', filePath: '/old' }];
const newApps = [
  { label: 'Z', filePath: '/z' },
  { label: 'A', filePath: '/a' },
];
const cacheFile = path.join('test-cache', 'installed-apps.json');

describe('installed application cache', () => {
  beforeEach(() => {
    jest.resetModules();
    jest.resetAllMocks();
    mockRead.mockRejectedValue(Object.assign(new Error('missing'), { code: 'ENOENT' }));
    mockScan.mockResolvedValue(newApps);
  });

  it('shares cold reads, scans, and writes without changing platform order', async () => {
    const { listInstalledApps } = await import('../appList');
    const results = await Promise.all([listInstalledApps(), listInstalledApps()]);

    expect(results).toEqual([newApps, newApps]);
    expect(mockRead).toHaveBeenCalledTimes(1);
    expect(mockScan).toHaveBeenCalledTimes(1);
    expect(mockMkdir).toHaveBeenCalledWith('test-cache', { recursive: true });
    expect(mockWrite).toHaveBeenCalledTimes(1);
    expect(mockWrite.mock.calls[0][0]).toBe(cacheFile);
    expect(JSON.parse(mockWrite.mock.calls[0][1])).toEqual(newApps);
    expect(mockWarn).not.toHaveBeenCalled();
  });

  it('returns fresh apps without waiting for the cache and shares them while writing', async () => {
    let finishWrite!: () => void;
    mockWrite.mockReturnValueOnce(new Promise<void>((resolve) => (finishWrite = resolve)));
    const { listInstalledApps } = await import('../appList');
    const received = jest.fn();
    const first = listInstalledApps().then(received);
    await setImmediate();
    const second = listInstalledApps().then(received);
    await setImmediate();
    try {
      expect(received).toHaveBeenCalledTimes(2);
      expect(received).toHaveBeenCalledWith(newApps);
      expect(mockScan).toHaveBeenCalledTimes(1);
      expect(mockWrite).toHaveBeenCalledTimes(1);
    } finally {
      finishWrite();
      await Promise.all([first, second]);
    }
  });

  it('serves cached rows during the entire refresh and reads again after the write', async () => {
    let finishScan!: (apps: InstalledApp[]) => void;
    let finishWrite!: () => void;
    mockRead.mockResolvedValue(JSON.stringify(oldApps));
    mockScan.mockReturnValueOnce(new Promise<InstalledApp[]>((resolve) => (finishScan = resolve)));
    mockWrite.mockReturnValueOnce(new Promise<void>((resolve) => (finishWrite = resolve)));
    const { listInstalledApps } = await import('../appList');

    await expect(listInstalledApps()).resolves.toEqual(oldApps);
    await expect(listInstalledApps()).resolves.toEqual(oldApps);
    expect(mockScan).toHaveBeenCalledTimes(1);
    finishScan(newApps);
    await setImmediate();
    expect(mockWrite).toHaveBeenCalledTimes(1);
    await expect(listInstalledApps()).resolves.toEqual(oldApps);
    expect(mockRead).toHaveBeenCalledTimes(1);
    expect(mockScan).toHaveBeenCalledTimes(1);

    mockRead.mockResolvedValue(JSON.stringify(newApps));
    finishWrite();
    await setImmediate();
    await expect(listInstalledApps()).resolves.toEqual(newApps);
    await setImmediate();
    expect(mockRead).toHaveBeenCalledTimes(2);
    expect(mockScan).toHaveBeenCalledTimes(2);
    expect(mockWrite).toHaveBeenCalledTimes(1);
  });

  it('releases failed cold scans for a later retry', async () => {
    mockScan.mockRejectedValueOnce(new Error('scan failed'));
    const { listInstalledApps } = await import('../appList');
    const batch = await Promise.allSettled([listInstalledApps(), listInstalledApps()]);
    expect(batch.map(({ status }) => status)).toEqual(['rejected', 'rejected']);
    expect(mockWrite).not.toHaveBeenCalled();
    await expect(listInstalledApps()).resolves.toEqual(newApps);
    expect(mockScan).toHaveBeenCalledTimes(2);
  });

  it('keeps an empty cached list available on refresh failure and retries on the next call', async () => {
    mockRead.mockResolvedValue('[]');
    mockScan.mockRejectedValueOnce(new Error('scan failed'));
    const { listInstalledApps } = await import('../appList');
    await expect(listInstalledApps()).resolves.toEqual([]);
    await setImmediate();
    expect(mockWrite).not.toHaveBeenCalled();
    expect(mockWarn).toHaveBeenCalledTimes(1);
    await expect(listInstalledApps()).resolves.toEqual([]);
    await setImmediate();
    expect(mockScan).toHaveBeenCalledTimes(2);
    expect(mockWrite).toHaveBeenCalledTimes(1);
  });

  it('refreshes a same-length list when a path, label or platform order changes', async () => {
    const { listInstalledApps } = await import('../appList');
    for (const cached of [
      [{ ...newApps[0], filePath: '/moved' }, newApps[1]],
      [newApps[0], { ...newApps[1], label: 'Renamed' }],
      [...newApps].reverse(),
    ]) {
      mockRead.mockResolvedValueOnce(JSON.stringify(cached));
      await expect(listInstalledApps()).resolves.toEqual(cached);
      await setImmediate();
    }
    expect(mockWrite).toHaveBeenCalledTimes(3);
    for (const [, data] of mockWrite.mock.calls) {
      expect(JSON.parse(data)).toEqual(newApps);
    }
  });

  it.each(['{', '{}', '[null]', '[{"label":"missing path"}]'])(
    'rebuilds invalid cache content %s and returns results even on a write failure',
    async (content) => {
      mockRead.mockResolvedValue(content);
      mockWrite.mockRejectedValueOnce(new Error('read-only'));
      const { listInstalledApps } = await import('../appList');
      await expect(listInstalledApps()).resolves.toEqual(newApps);
      await setImmediate();
      expect(mockWarn).toHaveBeenCalledTimes(2);
    },
  );
});
