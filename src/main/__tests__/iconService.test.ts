import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import type { KeyConfig } from '../../shared/types';
import { getIcon } from '../iconService';
import { CACHE_TTL, CLEANUP_DELAY, initIconService, writeCachedPng } from '../iconService/common';

const mockPng = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAwUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);
const dataUrl = `data:image/png;base64,${mockPng.toString('base64')}`;
const mockExtract = jest.fn();
let mockCacheDir: string;

jest.mock('../paths', () => ({
  get CACHE_DIR_PATH() {
    return mockCacheDir;
  },
  ensureDir: (dir: string) => fs.mkdirSync(dir, { recursive: true }),
}));
jest.mock('../logger', () => ({
  debug: jest.fn(),
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
}));
jest.mock('../platform', () => ({ IS_WINDOWS: true }));
jest.mock('../iconService/win', () => ({
  extractIcon: (key: KeyConfig) => mockExtract(key),
}));
jest.mock('electron', () => ({
  nativeImage: {
    createFromBuffer: (bytes: Buffer) => ({ isEmpty: () => !bytes.equals(mockPng) }),
    createFromPath: (file: string) => ({
      isEmpty: () => !fs.readFileSync(file).equals(mockPng),
      toDataURL: () => dataUrl,
    }),
  },
}));

const key = { tabId: '1', id: 'Q', label: 'Tool', filePath: 'tool.exe' };

describe('icon service', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'maxlaunchpad-icons-test-'));
    mockCacheDir = path.join(tempDir, 'caches');
    mockExtract.mockReset().mockResolvedValue({
      isEmpty: () => false,
      toPNG: () => mockPng,
      toDataURL: () => dataUrl,
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('shares concurrent cache misses and serves later requests from a validated PNG', async () => {
    const keys = [key, { ...key, id: 'A' }, { ...key, label: 'Renamed' }];
    expect(await Promise.all(keys.map(getIcon))).toEqual(keys.map(() => dataUrl));
    expect(mockExtract).toHaveBeenCalledTimes(1);
    const [filename] = fs.readdirSync(mockCacheDir);
    expect(filename).toMatch(/^[0-9a-f]{32}\.png$/);
    expect(fs.readFileSync(path.join(mockCacheDir, filename))).toEqual(mockPng);
    await expect(getIcon(key)).resolves.toBe(dataUrl);
    expect(mockExtract).toHaveBeenCalledTimes(1);
  });

  it('does not share in-flight or cached icons across ambiguous path and argument boundaries', async () => {
    const first = { ...key, filePath: '/opt/tool|extra' };
    const second = { ...key, filePath: '/opt/tool', arguments: 'extra|' };
    mockExtract.mockImplementation(async ({ filePath }: KeyConfig) =>
      filePath === first.filePath ? { isEmpty: () => false, toPNG: () => mockPng } : null,
    );

    await expect(Promise.all([getIcon(first), getIcon(second)])).resolves.toEqual([dataUrl, null]);
    await expect(getIcon(second)).resolves.toBeNull();
    expect(mockExtract).toHaveBeenCalledTimes(3);
  });

  it('re-extracts damaged or empty PNGs and retries a failed extraction', async () => {
    await getIcon(key);
    const file = path.join(mockCacheDir, fs.readdirSync(mockCacheDir)[0]);
    fs.writeFileSync(file, mockPng.subarray(0, 12));
    await expect(getIcon(key)).resolves.toBe(dataUrl);
    expect(fs.readFileSync(file)).toEqual(mockPng);
    fs.writeFileSync(file, '');
    mockExtract.mockRejectedValueOnce(new Error('Cannot extract'));
    await expect(getIcon(key)).resolves.toBeNull();
    expect(fs.existsSync(file)).toBe(false);
    await expect(getIcon(key)).resolves.toBe(dataUrl);
    expect(mockExtract).toHaveBeenCalledTimes(4);
  });

  it('returns the extracted icon even when a file blocks creation of the cache directory', async () => {
    fs.writeFileSync(mockCacheDir, 'unavailable');
    await expect(getIcon(key)).resolves.toBe(dataUrl);
    expect(fs.readFileSync(mockCacheDir, 'utf8')).toBe('unavailable');
  });

  it('cleans up once without removing fresh, non-PNG or concurrently refreshed files', async () => {
    fs.mkdirSync(mockCacheDir);
    const expired = new Date(Date.now() - CACHE_TTL - 1000);
    for (const name of ['old.png', 'new.png', 'refresh.png', 'installed-apps.json']) {
      const file = path.join(mockCacheDir, name);
      fs.writeFileSync(file, 'fixture');
      if (name !== 'new.png') fs.utimesSync(file, expired, expired);
    }
    const timer = jest.spyOn(global, 'setTimeout').mockImplementation(jest.fn());
    initIconService();
    initIconService();
    expect(timer).toHaveBeenCalledTimes(1);
    expect(timer).toHaveBeenCalledWith(expect.any(Function), CLEANUP_DELAY);
    const [cleanup] = timer.mock.calls[0];
    timer.mockRestore();

    const refreshing = path.join(mockCacheDir, 'refresh.png');
    const unlink = fs.promises.unlink;
    let refresh!: Promise<void>;
    jest.spyOn(fs.promises, 'unlink').mockImplementation(async (file) => {
      if (file === refreshing) refresh = writeCachedPng(refreshing, mockPng);
      await unlink(file);
    });
    await (cleanup as () => Promise<void>)();
    await refresh;
    expect(fs.readFileSync(refreshing)).toEqual(mockPng);
    expect(fs.readdirSync(mockCacheDir).sort()).toEqual([
      'installed-apps.json',
      'new.png',
      'refresh.png',
    ]);
  });
});
