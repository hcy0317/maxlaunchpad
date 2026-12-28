import { mkdir, readFile, writeFile } from 'fs/promises';
import path from 'path';

import type { InstalledApp } from '../../shared/types';
import log from '../logger';
import { CACHE_DIR_PATH } from '../paths';
import { IS_LINUX, IS_MAC, IS_WINDOWS } from '../platform';
import { listLinuxApps } from './linux';
import { listMacApps } from './mac';
import { listWindowsApps } from './win';

const CACHE_FILE_PATH = path.join(CACHE_DIR_PATH, 'installed-apps.json');

let currentList: Promise<InstalledApp[]> | null = null;

async function scanInstalledApps(): Promise<InstalledApp[]> {
  if (IS_MAC) {
    return listMacApps();
  } else if (IS_WINDOWS) {
    return listWindowsApps();
  } else if (IS_LINUX) {
    return listLinuxApps();
  }
  return [];
}

async function readCache(): Promise<InstalledApp[] | null> {
  try {
    const apps: unknown = JSON.parse(await readFile(CACHE_FILE_PATH, 'utf8'));
    if (
      !Array.isArray(apps) ||
      !apps.every((app) => typeof app?.label === 'string' && typeof app?.filePath === 'string')
    ) {
      throw new Error('Invalid installed application cache');
    }
    return apps;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      log.warn('Failed to read apps cache', { scope: 'appList', error });
    }
    return null;
  }
}

async function writeCacheIfChanged(
  cached: InstalledApp[] | null,
  apps: InstalledApp[],
): Promise<void> {
  if (
    cached &&
    cached.length === apps.length &&
    apps.every((app, i) => app.label === cached[i].label && app.filePath === cached[i].filePath)
  ) {
    return;
  }

  try {
    await mkdir(CACHE_DIR_PATH, { recursive: true });
    await writeFile(CACHE_FILE_PATH, JSON.stringify(apps, null, 2), 'utf8');
  } catch (error) {
    log.warn('Failed to write apps cache', { scope: 'appList', error });
  }
}

export function listInstalledApps(): Promise<InstalledApp[]> {
  // Share the cold scan or the warm snapshot until the refresh finishes writing.
  // Later calls read the disk again, including after a failed scan.
  currentList ??= readCache().then((cached) => {
    const scan = scanInstalledApps();
    void scan
      .then(
        (apps) => writeCacheIfChanged(cached, apps),
        (error) => {
          // On a cold miss the caller receives the rejection directly.
          if (cached) log.warn('Background refresh failed', { scope: 'appList', error });
        },
      )
      .finally(() => {
        currentList = null;
      });
    return cached ?? scan;
  });
  return currentList;
}
