import { app, NativeImage, nativeImage } from 'electron';
import { access, readdir, readFile } from 'fs/promises';
import path from 'path';

import type { KeyConfig } from '../../shared/types';

const THEMES = [
  'Yaru',
  'Adwaita',
  'gnome',
  'hicolor',
  'ubuntu-mono-dark',
  'ubuntu-mono-light',
  'Humanity',
];
const SIZES = [
  '512x512',
  '256x256',
  '192x192',
  '128x128',
  '96x96',
  '64x64',
  '48x48',
  '32x32',
  '24x24',
  '16x16',
  'scalable',
  'symbolic',
];
const EXTENSIONS = ['.png', '.svg', '.xpm', '.ico'];
const DESKTOP_DIR = '/usr/share/applications';
const READ_LIMIT = 16;

function getIconBaseDirs(): string[] {
  const home = process.env.HOME || '';
  const xdgDataDirs = (process.env.XDG_DATA_DIRS || '').split(path.delimiter).filter(Boolean);

  const searchRoots = [
    path.join(home, '.local/share'),
    ...xdgDataDirs,
    '/usr/share',
    '/usr/local/share',
    '/var/lib/flatpak/exports/share',
    path.join(home, '.local/share/flatpak/exports/share'),
    '/var/lib/snapd/desktop',
  ];

  const iconDirs = new Set<string>();
  iconDirs.add(path.join(home, '.icons'));

  for (const root of searchRoots) {
    iconDirs.add(path.join(root, 'icons'));
  }

  return Array.from(iconDirs);
}

type DesktopEntry = { exec?: string; icon?: string };

// Overlapping cold misses share metadata. Release it, including negative
// lookups, after the last search so newly installed apps appear on the next visit.
class IconLookup {
  private readonly roots = getIconBaseDirs();
  private readonly directories = new Map<string, Promise<Set<string> | null>>();
  private readonly entries = new Map<string, Promise<DesktopEntry>>();
  private readonly batches: Promise<DesktopEntry[]>[] = [];
  private desktopFiles?: Promise<string[]>;
  private active = 0;
  private readonly waiting: Array<() => void> = [];

  private async read<T>(task: () => Promise<T>): Promise<T> {
    if (this.active < READ_LIMIT) this.active++;
    else await new Promise<void>((resolve) => this.waiting.push(resolve));
    try {
      return await task();
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.active--;
    }
  }

  private list(dir: string): Promise<Set<string> | null> {
    let pending = this.directories.get(dir);
    if (!pending) {
      pending = this.read(() => readdir(dir)).then(
        (names) => new Set(names),
        // A searchable directory may deny listing but allow a known file to be opened.
        (error: NodeJS.ErrnoException) =>
          error.code === 'ENOENT' || error.code === 'ENOTDIR' ? new Set<string>() : null,
      );
      this.directories.set(dir, pending);
    }
    return pending;
  }

  private desktop(file: string): Promise<DesktopEntry> {
    let pending = this.entries.get(file);
    if (!pending) {
      pending = this.read(() => readFile(file, 'utf8')).then(
        (text) => ({
          exec: text.match(/^Exec\s*=\s*(.+)$/m)?.[1],
          icon: text.match(/^Icon\s*=\s*(.+)$/m)?.[1].trim(),
        }),
        () => ({}),
      );
      this.entries.set(file, pending);
    }
    return pending;
  }

  private async resolveIconName(target: string): Promise<string> {
    if (target.endsWith('.desktop')) {
      const entry = await this.desktop(target);
      if (entry.icon) return entry.icon;
    }
    const executable = path.basename(target);
    this.desktopFiles ??= this.list(DESKTOP_DIR).then((names) =>
      Array.from(names ?? []).filter((name) => name.endsWith('.desktop')),
    );
    const files = await this.desktopFiles;
    // Read ahead one batch while preserving the original directory order and
    // first substring match. An early hit need not load every desktop file.
    for (let i = 0; i < files.length; i += READ_LIMIT) {
      const batch = (this.batches[i / READ_LIMIT] ??= Promise.all(
        files.slice(i, i + READ_LIMIT).map((file) => this.desktop(path.join(DESKTOP_DIR, file))),
      ));
      for (const entry of await batch) {
        if (entry.icon && entry.exec?.includes(executable)) return entry.icon;
      }
    }
    return executable.toLowerCase();
  }

  private async load(file: string, listed: boolean): Promise<NativeImage | null> {
    try {
      if (!listed) await this.read(() => access(file));
      const icon = nativeImage.createFromPath(file);
      return icon.isEmpty() ? null : icon;
    } catch {
      return null;
    }
  }

  private async findIn(dir: string, names: string[]): Promise<NativeImage | null> {
    const files = await this.list(dir);
    for (const name of names) {
      for (const ext of EXTENSIONS) {
        const file = `${name}${ext}`;
        const listed = files !== null && !file.includes('/');
        if (listed && !files.has(file)) continue;
        const icon = await this.load(path.join(dir, file), listed);
        if (icon) return icon;
      }
    }
    return null;
  }

  async find(target: string): Promise<NativeImage | null> {
    const iconName = await this.resolveIconName(target);
    if (!iconName) return null;
    if (path.isAbsolute(iconName)) return this.load(iconName, false);
    const ext = path.extname(iconName);
    const name = EXTENSIONS.includes(ext) ? iconName.slice(0, -ext.length) : iconName;
    const names = name.endsWith('-symbolic') ? [name] : [name, `${name}-symbolic`];
    for (const base of this.roots) {
      const themes = await this.list(base);
      for (const theme of THEMES) {
        if (themes && !themes.has(theme)) continue;
        const root = path.join(base, theme);
        const sizes = await this.list(root);
        for (const size of SIZES) {
          if (sizes && !sizes.has(size)) continue;
          const icon = await this.findIn(path.join(root, size, 'apps'), names);
          if (icon) return icon;
        }
      }
    }
    for (const dir of [
      '/usr/share/pixmaps',
      path.join(process.env.HOME || '', '.local/share/pixmaps'),
    ]) {
      const icon = await this.findIn(dir, [name]);
      if (icon) return icon;
    }
    return null;
  }
}

let lookup: IconLookup | undefined;
let activeSearches = 0;

export async function extractIcon(keyConfig: KeyConfig): Promise<NativeImage | null> {
  const target = keyConfig.iconPath || keyConfig.filePath;
  lookup ??= new IconLookup();
  activeSearches++;
  try {
    const icon = await lookup.find(target);
    if (icon) return icon;
  } finally {
    if (--activeSearches === 0) lookup = undefined;
  }
  try {
    return await app.getFileIcon(target, { size: 'large' });
  } catch {
    return null;
  }
}
