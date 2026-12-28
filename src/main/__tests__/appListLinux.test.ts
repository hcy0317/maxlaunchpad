import { readdir, readFile } from 'fs/promises';

import { listLinuxApps } from '../appList/linux';

jest.mock('path', () => jest.requireActual('node:path').posix);
jest.mock('os', () => ({ homedir: () => '/home/fixture' }));
jest.mock('fs/promises', () => ({ readdir: jest.fn(), readFile: jest.fn() }));

const system = '/usr/share/applications';
const user = '/home/fixture/.local/share/applications';
const desktop = (label: string) => `[Desktop Entry]\nName=${label}\nExec=/bin/program\n`;

describe('Linux application discovery', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    (readdir as jest.Mock).mockRejectedValue(new Error('Directory does not exist'));
  });

  it('limits reads to 16 and preserves discovery order for equal labels despite late reads', async () => {
    const files = Array.from({ length: 49 }, (_, i) => `${i}.desktop`);
    (readdir as jest.Mock).mockResolvedValueOnce(files);
    let active = 0;
    let peak = 0;
    (readFile as jest.Mock).mockImplementation(async (path: string) => {
      peak = Math.max(peak, ++active);
      await Promise.resolve();
      if (path.endsWith('0.desktop')) await Promise.resolve();
      active--;
      return desktop('Same label');
    });

    const apps = await listLinuxApps();
    expect(apps.map((app) => app.filePath)).toEqual(files.map((name) => `${system}/${name}`));
    expect(peak).toBe(16);
    expect(active).toBe(0);
  });

  it('keeps the first filename even if hidden or unreadable and skips broken entries independently', async () => {
    const entries = new Map([
      [system, ['first.desktop', 'hidden.desktop', 'broken.desktop', 'ignored.txt', 'z.desktop']],
      [user, ['first.desktop', 'hidden.desktop', 'broken.desktop', 'a.desktop']],
    ]);
    (readdir as jest.Mock).mockImplementation(async (dir: string) => {
      if (!entries.has(dir)) throw new Error('Missing directory');
      return entries.get(dir);
    });
    (readFile as jest.Mock).mockImplementation(async (path: string) => {
      if (path === `${system}/broken.desktop`) throw new Error('No read permission');
      if (path === `${system}/hidden.desktop`) return `${desktop('Hidden')}\nHidden=TRUE`;
      if (path === `${system}/first.desktop`) return desktop('First');
      if (path === `${user}/a.desktop`) return desktop('Alpha');
      if (path === `${system}/z.desktop`) return desktop('Zulu');
      return desktop('Wrong source');
    });

    expect(await listLinuxApps()).toEqual([
      { label: 'Alpha', filePath: `${user}/a.desktop` },
      { label: 'First', filePath: `${system}/first.desktop` },
      { label: 'Zulu', filePath: `${system}/z.desktop` },
    ]);
    expect(readFile).toHaveBeenCalledTimes(5);
    expect(readdir).toHaveBeenCalledTimes(6);
  });

  it('ignores incomplete, excluded and non-application entries without reading the wrong section', async () => {
    const contents = [
      '[Desktop Entry]\nName=No Exec\n[Desktop Action Test]\nExec=other',
      '[Desktop Entry]\nExec=/program',
      `${desktop('Background')}\nNoDisplay=true`,
      '[Not a Desktop Entry]\nName=Ignored\nExec=other',
      `${desktop('Visible')}\n[Desktop Action Test]\nHidden=true`,
    ];
    (readdir as jest.Mock).mockResolvedValueOnce(contents.map((_, i) => `${i}.desktop`));
    (readFile as jest.Mock).mockImplementation(async (path: string) =>
      contents.find((_, i) => path === `${system}/${i}.desktop`),
    );
    expect(await listLinuxApps()).toEqual([{ label: 'Visible', filePath: `${system}/4.desktop` }]);
  });
});
