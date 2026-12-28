import { app } from 'electron';
import { readFile } from 'fs/promises';

import { extractIcon } from '../iconService/win';
import { createIconQuery } from '../iconService/winBatch';
import { runPowerShell } from '../utils/powershell';

jest.mock('electron', () => ({
  app: { getFileIcon: jest.fn() },
  nativeImage: {
    createFromBuffer: (bytes: Buffer) => ({
      isEmpty: () => !bytes.length,
      toPNG: () => bytes,
    }),
  },
}));
jest.mock('fs/promises', () => ({ readFile: jest.fn() }));
jest.mock('../utils/powershell', () => ({
  ...jest.requireActual('../utils/powershell'),
  runPowerShell: jest.fn(),
}));

const key = (filePath: string) => ({ tabId: '1', id: 'Q', label: 'Demo', filePath });
const base64 = (s: string) => Buffer.from(s).toString('base64');

function readTargets(script: string): string[] {
  const payload = script.match(/FromBase64String\('([^']+)'\)/)?.[1];
  if (!payload) throw new Error('Missing batch payload');
  return JSON.parse(Buffer.from(payload, 'base64').toString('utf8'));
}

describe('Windows icon extraction', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    jest.mocked(app.getFileIcon).mockRejectedValue(new Error('No system icon'));
  });

  it('shares a jumbo extraction script and keeps the fallback local to each missing icon', async () => {
    jest
      .mocked(runPowerShell)
      .mockResolvedValueOnce(JSON.stringify([base64('first'), null, base64('last')]))
      .mockResolvedValueOnce(JSON.stringify([base64('shortcut')]));
    const files = ["C:\\O'Brien\\一.exe", 'C:\\Tool.lnk', 'C:\\Last.exe'];
    const icons = await Promise.all(files.map((file) => extractIcon(key(file))));

    expect(icons.map((icon) => icon?.toPNG().toString())).toEqual(['first', 'shortcut', 'last']);
    expect(runPowerShell).toHaveBeenCalledTimes(2);
    const [jumbo, associated] = jest.mocked(runPowerShell).mock.calls;
    expect(readTargets(jumbo[0])).toEqual(files);
    expect(readTargets(associated[0])).toEqual([files[1]]);
    expect(app.getFileIcon).not.toHaveBeenCalled();
  });

  it('queries UWP packages once, handling missing packages and unreadable assets independently', async () => {
    jest.mocked(runPowerShell).mockResolvedValue(JSON.stringify(['first.png', null, 'gone.png']));
    (readFile as jest.Mock)
      .mockResolvedValueOnce(Buffer.from('first'))
      .mockRejectedValueOnce(new Error('No such file'));
    const keys = [
      { ...key('explorer.exe'), arguments: 'shell:AppsFolder\\First!App' },
      key('shell:AppsFolder\\Missing!App'),
      key('shell:AppsFolder\\Gone!App'),
    ];
    const icons = await Promise.all(keys.map(extractIcon));

    expect(icons[0]?.toPNG().toString()).toBe('first');
    expect(icons.slice(1)).toEqual([null, null]);
    expect(runPowerShell).toHaveBeenCalledTimes(1);
    expect(runPowerShell).toHaveBeenCalledWith(expect.stringContaining('Get-AppxPackage'));
    expect(app.getFileIcon).toHaveBeenCalledTimes(2);
    expect(app.getFileIcon).toHaveBeenCalledWith(keys[1].filePath, { size: 'large' });
    expect(app.getFileIcon).toHaveBeenCalledWith(keys[2].filePath, { size: 'large' });
  });

  it('shares Win32 app discovery and only extracts the targets it resolved', async () => {
    jest
      .mocked(runPowerShell)
      .mockResolvedValueOnce(JSON.stringify(['C:\\One.exe', null, 'C:\\Two.exe']))
      .mockResolvedValueOnce(JSON.stringify([base64('one'), base64('two')]));
    const keys = ['One', 'Missing', 'Two'].map((name) => key(`shell:AppsFolder\\Vendor.${name}`));
    const icons = await Promise.all(keys.map(extractIcon));

    expect(icons.map((icon) => icon?.toPNG().toString())).toEqual(['one', undefined, 'two']);
    const [discovery, jumbo] = jest.mocked(runPowerShell).mock.calls;
    expect(readTargets(discovery[0])).toEqual(['Vendor.One', 'Vendor.Missing', 'Vendor.Two']);
    expect(readTargets(jumbo[0])).toEqual(['C:\\One.exe', 'C:\\Two.exe']);
    expect(app.getFileIcon).toHaveBeenCalledTimes(1);
  });

  it('shares one extraction target across ordinary arguments without merging UWP identities', async () => {
    const target = 'C:\\Tool.exe';
    const files = Array.from({ length: 40 }, (_, i) => ({
      ...key(target),
      arguments: `--project ${i}`,
    }));
    jest.mocked(runPowerShell).mockImplementation(async (script) => {
      const targets = readTargets(script);
      return JSON.stringify(script.includes('Get-AppxPackage') ? targets : targets.map(base64));
    });
    (readFile as jest.Mock).mockImplementation(async (file: string) => Buffer.from(file));
    const extracted = await Promise.all(files.map(extractIcon));
    expect(extracted.every((icon) => icon?.toPNG().toString() === target)).toBe(true);
    expect(runPowerShell).toHaveBeenCalledTimes(1);
    expect(readTargets(jest.mocked(runPowerShell).mock.calls[0][0])).toEqual([target]);

    const uwp = ['First', 'Second', 'First'].map((family) => ({
      ...key('explorer.exe'),
      arguments: `shell:AppsFolder\\${family}!App`,
    }));
    const apps = await Promise.all(uwp.map(extractIcon));
    expect(apps.map((icon) => icon?.toPNG().toString())).toEqual(['First', 'Second', 'First']);
    expect(readTargets(jest.mocked(runPowerShell).mock.calls[1][0])).toEqual(['First', 'Second']);
    expect(runPowerShell).toHaveBeenCalledTimes(2);
  });

  it('keeps a slow UNC share out of the local batch and preserves its fallback order', async () => {
    const local = 'C:\\Tool.exe';
    const network = [
      '\\\\server\\share\\tool.exe',
      '//server/share/photo.exe',
      '\\\\?\\UNC\\server\\share\\tool.exe',
    ];
    const calls: string[][] = [];
    jest.mocked(runPowerShell).mockImplementation(async (script) => {
      const files = readTargets(script);
      calls.push(files);
      if (files.includes(network[0]) && script.includes('[JumboIcon]::Extract')) return null;
      return JSON.stringify(files.map(base64));
    });
    const files = [local, network[0], '\\\\?\\D:\\Other.exe', network[1], network[2]];
    const icons = await Promise.all(files.map((file) => extractIcon(key(file))));
    expect(icons.map((icon) => icon?.toPNG().toString())).toEqual(files);
    expect(calls).toEqual([[local, files[2]], network, network]);
    expect(app.getFileIcon).not.toHaveBeenCalled();
  });

  it('splits a full keyboard into bounded requests without reordering results', async () => {
    jest.mocked(runPowerShell).mockImplementation(async (script) => {
      const targets = readTargets(script);
      return JSON.stringify(targets.map(base64));
    });
    const files = Array.from({ length: 40 }, (_, i) => `C:\\Tool-${i}.exe`);
    const icons = await Promise.all(files.map((file) => extractIcon(key(file))));

    expect(icons.map((icon) => icon?.toPNG().toString())).toEqual(files);
    expect(runPowerShell).toHaveBeenCalledTimes(3);
  });

  it('keeps a local slot available while multiple UNC batches time out', async () => {
    jest.useFakeTimers();
    try {
      const start = Date.now();
      const starts: Array<[string, number]> = [];
      jest.mocked(runPowerShell).mockImplementation(async (script) => {
        const targets = readTargets(script);
        starts.push([targets[0], Date.now() - start]);
        if (targets[0].startsWith('\\\\')) {
          return new Promise<null>((resolve) => setTimeout(() => resolve(null), 15000));
        }
        return JSON.stringify(targets);
      });

      const query = createIconQuery('fixture');
      const files = Array.from({ length: 49 }, (_, i) => `\\\\server\\share\\${i}.exe`);
      const remote = Promise.all(files.map(query));
      await jest.advanceTimersByTimeAsync(100);
      const local = createIconQuery('other strategy')('C:\\Local.exe');
      await jest.runAllTimersAsync();

      expect(starts).toEqual([
        [files[0], 10],
        [files[16], 10],
        [files[32], 10],
        ['C:\\Local.exe', 110],
        [files[48], 15010],
      ]);
      await expect(local).resolves.toBe('C:\\Local.exe');
      await expect(remote).resolves.toEqual(files.map(() => null));
    } finally {
      jest.useRealTimers();
    }
  });

  it('uses four local slots and serves an older waiting share first after rejection', async () => {
    jest.useFakeTimers();
    try {
      const release: Array<() => void> = [];
      jest.mocked(runPowerShell).mockImplementation((script) => {
        const targets = readTargets(script);
        if (targets.length === 1) return Promise.resolve(JSON.stringify(targets));
        return new Promise((resolve, reject) => {
          release.push(() => {
            if (targets[0] === '0') reject(new Error('process failed'));
            else resolve(JSON.stringify(targets));
          });
        });
      });

      const query = createIconQuery('fixture');
      const page = Array.from({ length: 64 }, (_, i) => query(String(i)));
      const share = '\\\\server\\share\\next.exe';
      const remote = query(share);
      const last = query('next-page');
      await jest.advanceTimersByTimeAsync(50);
      expect(runPowerShell).toHaveBeenCalledTimes(4);
      release[0]();
      await expect(remote).resolves.toBe(share);
      await expect(last).resolves.toBe('next-page');
      expect(
        jest
          .mocked(runPowerShell)
          .mock.calls.slice(4)
          .map(([script]) => readTargets(script)),
      ).toEqual([[share], ['next-page']]);
      release.slice(1).forEach((finish) => finish());
      const results = await Promise.all(page);
      expect(results[0]).toBeNull();
      expect(results[63]).toBe('63');
    } finally {
      jest.useRealTimers();
    }
  });

  it('discards malformed batches, falls back to the OS and allows a new batch to succeed', async () => {
    jest
      .mocked(runPowerShell)
      .mockResolvedValueOnce('not JSON')
      .mockResolvedValueOnce(JSON.stringify(['wrong', 'length']))
      .mockResolvedValueOnce(JSON.stringify([base64('retry')]));
    const input = key('C:\\Retry.exe');

    await expect(extractIcon(input)).resolves.toBeNull();
    expect(app.getFileIcon).toHaveBeenCalledWith(input.filePath, { size: 'large' });
    const retry = await extractIcon(input);
    expect(retry?.toPNG().toString()).toBe('retry');
  });
});
