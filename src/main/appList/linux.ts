import { readdir, readFile } from 'fs/promises';
import os from 'os';
import { join } from 'path';

import type { InstalledApp } from '../../shared/types';

const READ_BATCH_SIZE = 16;

function getDesktopDirs(): string[] {
  const home = os.homedir();
  return [
    '/usr/share/applications',
    '/usr/local/share/applications',
    join(home, '.local/share/applications'),
    '/var/lib/flatpak/exports/share/applications',
    join(home, '.local/share/flatpak/exports/share/applications'),
    '/var/lib/snapd/desktop/applications',
  ];
}

/** Parse .desktop file, return app name or null if should be skipped */
function parseDesktopName(content: string): string | null {
  const lines = content.split('\n');
  let inDesktopEntry = false;
  let name = '';
  let hasExec = false;

  for (const line of lines) {
    const trimmed = line.trim();

    if (trimmed === '[Desktop Entry]') {
      inDesktopEntry = true;
      continue;
    }

    // Stop at next section
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      if (inDesktopEntry) break;
      continue;
    }

    if (!inDesktopEntry) continue;

    const match = trimmed.match(/^([^=]+)=(.*)$/);
    if (!match) continue;

    const [, key, value] = match;

    switch (key) {
      case 'Name':
        if (!name) name = value;
        break;
      case 'Exec':
        hasExec = true;
        break;
      case 'NoDisplay':
      case 'Hidden':
        if (value.toLowerCase() === 'true') return null;
        break;
    }
  }

  return name && hasExec ? name : null;
}

async function readApp(filePath: string): Promise<InstalledApp | null> {
  try {
    const name = parseDesktopName(await readFile(filePath, 'utf8'));
    return name ? { label: name, filePath } : null;
  } catch {
    // One unreadable entry shouldn't discard the rest of its batch.
    return null;
  }
}

export async function listLinuxApps(): Promise<InstalledApp[]> {
  const results: InstalledApp[] = [];
  const seen = new Set<string>();
  for (const dir of getDesktopDirs()) {
    let entries: string[];
    try {
      entries = await readdir(dir);
    } catch {
      continue;
    }

    // Claim names before reading. An earlier entry shadows later directories
    // even if hidden or unreadable. Promise.all also keeps equal labels stable.
    const paths: string[] = [];
    for (const entry of entries) {
      if (!entry.endsWith('.desktop') || seen.has(entry)) continue;
      seen.add(entry);
      paths.push(join(dir, entry));
    }
    for (let i = 0; i < paths.length; i += READ_BATCH_SIZE) {
      const batch = await Promise.all(paths.slice(i, i + READ_BATCH_SIZE).map(readApp));
      for (const app of batch) if (app) results.push(app);
    }
  }

  results.sort((a, b) => a.label.localeCompare(b.label));
  return results;
}
