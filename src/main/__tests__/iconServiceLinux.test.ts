import { posix } from 'node:path';

import { app, nativeImage } from 'electron';
import fs from 'fs';
import { access, readdir, readFile } from 'fs/promises';

import { extractIcon } from '../iconService/linux';

jest.mock('path', () => jest.requireActual('node:path').posix);
jest.mock('electron', () => ({
  app: { getFileIcon: jest.fn() },
  nativeImage: { createFromPath: jest.fn() },
}));
jest.mock('fs/promises', () => ({ access: jest.fn(), readdir: jest.fn(), readFile: jest.fn() }));
jest.mock('fs', () => ({ existsSync: jest.fn(), readFileSync: jest.fn(), readdirSync: jest.fn() }));

const home = '/home/fixture';
const desktop = '/usr/share/applications';
const files = new Map<string, string>();
const dirs = new Map<string, Set<string>>();
const unreadable = new Set<string>();
const file = (filePath: string) => ({ tabId: '1', id: 'Q', label: 'Application', filePath });
const add = (name: string, data = 'image') => {
  files.set(name, data);
  for (let child = name; child !== '/'; child = posix.dirname(child)) {
    const parent = posix.dirname(child);
    if (!dirs.has(parent)) dirs.set(parent, new Set());
    dirs.get(parent)!.add(posix.basename(child));
  }
};
const check = (name: string) => {
  if (unreadable.has(name)) throw Object.assign(new Error(name), { code: 'EACCES' });
  if (!files.has(name) && !dirs.has(name)) {
    throw Object.assign(new Error(name), { code: 'ENOENT' });
  }
};
const image = (name: string) => ({
  isEmpty: () => files.get(name) !== 'image',
  toPNG: () => Buffer.from(name),
});
const extract = async (name: string) => (await extractIcon(file(name)))?.toPNG().toString();

describe('Linux icon discovery', () => {
  const originalEnv = process.env;
  let active = 0;
  let peak = 0;

  beforeEach(() => {
    jest.resetAllMocks();
    process.env = { ...originalEnv, HOME: home, XDG_DATA_DIRS: '/opt/shared:/usr/share' };
    files.clear();
    dirs.clear();
    unreadable.clear();
    active = peak = 0;
    (access as jest.Mock).mockImplementation(async (name: string) => check(name));
    (readdir as jest.Mock).mockImplementation(async (dir: string) => {
      check(dir);
      return Array.from(dirs.get(dir)!);
    });
    (readFile as jest.Mock).mockImplementation(async (name: string) => {
      peak = Math.max(peak, ++active);
      await Promise.resolve();
      active--;
      check(name);
      return files.get(name);
    });
    (nativeImage.createFromPath as jest.Mock).mockImplementation(image);
    (app.getFileIcon as jest.Mock).mockImplementation(async (name: string) =>
      image(`system:${name}`),
    );
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it('uses explicit desktop entries and absolute icons before any system scan', async () => {
    add('/custom/app.desktop', 'Icon = /opt/app.png\n');
    add('/opt/app.png');
    expect(await extract('/custom/app.desktop')).toBe('/opt/app.png');
    expect(readdir).not.toHaveBeenCalled();
    expect(app.getFileIcon).not.toHaveBeenCalled();
    add('/opt/app.png', 'damaged');
    expect(await extract('/custom/app.desktop')).toBe('system:/custom/app.desktop');
  });

  it('preserves root, theme, size, extension and symbolic fallback precedence', async () => {
    add('/custom/app.desktop', 'Icon=tool.svg');
    add('/usr/share/icons/Yaru/512x512/apps/tool.png');
    add('/opt/shared/icons/Adwaita/512x512/apps/tool.png');
    add('/opt/shared/icons/Yaru/64x64/apps/tool.png');
    const first = '/opt/shared/icons/Yaru/128x128/apps/tool';
    add(`${first}-symbolic.png`);
    add(`${first}.svg`);
    add(`${first}.png`, 'damaged');
    expect(await extract('/custom/app.desktop')).toBe(`${first}.svg`);
    add(`${first}.svg`, 'damaged');
    expect(await extract('/custom/app.desktop')).toBe(`${first}-symbolic.png`);
    expect(app.getFileIcon).not.toHaveBeenCalled();
  });

  it('falls back to pixmaps and can find a known file in an unlistable directory', async () => {
    add('/usr/share/pixmaps/tool.png');
    add(`${home}/.local/share/pixmaps/tool.png`);
    unreadable.add('/usr/share/pixmaps');
    expect(await extract('/opt/Tool')).toBe('/usr/share/pixmaps/tool.png');
    expect(app.getFileIcon).not.toHaveBeenCalled();
  });

  it('keeps the first usable Exec substring match and stops reading after that batch', async () => {
    add(`${desktop}/unrelated.desktop`, 'Exec=/bin/different\nIcon=other');
    add(`${desktop}/first.desktop`, 'Exec=/usr/bin/supertool --flag\nIcon=/first.png');
    add(`${desktop}/second.desktop`, 'Exec=/bin/tool\nIcon=/second.png');
    for (let i = 0; i < 100; i++) add(`${desktop}/${i}.desktop`, 'Exec=other\nIcon=unused');
    add('/first.png');
    add('/second.png');
    expect(await extract('/bin/tool')).toBe('/first.png');
    expect(jest.mocked(readFile).mock.calls.length).toBeLessThanOrEqual(16);
  });

  it('shares directory and metadata reads only while requests overlap', async () => {
    for (let i = 0; i < 100; i++) add(`${desktop}/${i}.desktop`, `Exec=other-${i}\nIcon=other`);
    add('/usr/share/icons/Yaru/48x48/apps/unrelated.png');
    const paths = Array.from({ length: 40 }, (_, i) => `/bin/missing-${i}`);
    expect(await Promise.all(paths.map(extract))).toEqual(paths.map((name) => `system:${name}`));
    expect(readFile).toHaveBeenCalledTimes(100);
    expect(fs.existsSync).not.toHaveBeenCalled();
    expect(fs.readdirSync).not.toHaveBeenCalled();
    expect(fs.readFileSync).not.toHaveBeenCalled();
    const visited = jest.mocked(readdir).mock.calls.map(([dir]) => dir);
    expect(visited.length).toBe(new Set(visited).size);
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(16);
    expect(nativeImage.createFromPath).not.toHaveBeenCalled();
    add(`${desktop}/0.desktop`, 'Exec=missing-0\nIcon=/new.png');
    add('/new.png');
    expect(await extract(paths[0])).toBe('/new.png');
  });

  it('bounds concurrent direct reads and retries unreadable files on the next visit', async () => {
    const paths = Array.from({ length: 40 }, (_, i) => `/custom/entry-${i}.desktop`);
    for (const name of paths) add(name, 'Icon=/icon.png');
    add('/icon.png');
    unreadable.add(paths[0]);
    const icons = await Promise.all(paths.map(extract));
    expect(icons[0]).toBe(`system:${paths[0]}`);
    expect(icons.slice(1)).toEqual(paths.slice(1).map(() => '/icon.png'));
    expect(peak).toBeLessThanOrEqual(16);
    unreadable.clear();
    expect(await extract(paths[0])).toBe('/icon.png');
  });

  it('reuses a directly requested desktop file during a mixed search and skips broken entries', async () => {
    const broken = `${desktop}/broken.desktop`;
    const target = `${desktop}/tool.desktop`;
    add(broken, 'Exec=/bin/tool\nIcon=/wrong.png');
    unreadable.add(broken);
    add(target, 'Exec=/bin/tool\nIcon=/tool.png');
    add('/tool.png');
    expect(await Promise.all([extract(target), extract('/bin/tool')])).toEqual([
      '/tool.png',
      '/tool.png',
    ]);
    expect(readFile).toHaveBeenCalledTimes(2);
  });

  it('returns null when neither the file nor the system fallback is usable', async () => {
    jest.mocked(app.getFileIcon).mockRejectedValue(new Error('No system icon'));
    await expect(extractIcon(file('/bin/absent'))).resolves.toBeNull();
  });
});
