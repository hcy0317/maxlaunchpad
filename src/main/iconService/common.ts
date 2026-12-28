import { nativeImage } from 'electron';
import { mkdir, readdir, readFile, stat, unlink, writeFile } from 'fs/promises';
import path from 'path';

import log from '../logger';
import { CACHE_DIR_PATH } from '../paths';

const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.ico', '.icns'];

export function isImageFile(filePath: string): boolean {
  const lower = filePath.toLowerCase();
  return IMAGE_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

export const CACHE_TTL = 30 * 24 * 60 * 60 * 1000; // 30 days
export const CLEANUP_DELAY = 10 * 60 * 1000; // 10 minutes after startup

const PNG_SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex');
const CLEANUP_BATCH_SIZE = 16;
const mutations = new Map<string, Promise<unknown>>();

// Keep the age check and its deletion together relative to a refresh of the same file.
// Other icons and ordinary cache hits remain independent.
async function mutatePng<T>(file: string, task: () => Promise<T>): Promise<T> {
  const previous = mutations.get(file);
  const current = previous ? previous.then(task, task) : task();
  mutations.set(file, current);
  try {
    return await current;
  } finally {
    if (mutations.get(file) === current) mutations.delete(file);
  }
}

export async function readCachedPng(file: string): Promise<Buffer | null> {
  const bytes = await readFile(file).catch((): null => null);
  if (!bytes) return null;

  try {
    if (
      bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE) &&
      !nativeImage.createFromBuffer(bytes).isEmpty()
    ) {
      return bytes;
    }
  } catch {
    // Invalid images, including truncated PNGs, are cache misses.
  }
  await mutatePng(file, () => unlink(file)).catch((): void => {});
  return null;
}

export async function writeCachedPng(file: string, png: Buffer): Promise<void> {
  try {
    await mutatePng(file, async () => {
      await mkdir(CACHE_DIR_PATH, { recursive: true });
      await writeFile(file, png);
    });
  } catch (error) {
    // The caller can still display the extracted icon if the cache is read-only.
    log.warn('Failed to cache icon', { scope: 'iconService', error });
  }
}

let isCleanupScheduled = false;

async function removeExpiredPng(file: string, now: number): Promise<boolean> {
  try {
    const filePath = path.join(CACHE_DIR_PATH, file);
    return await mutatePng(filePath, async () => {
      const stats = await stat(filePath);
      if (now - stats.mtimeMs < CACHE_TTL) return false;
      await unlink(filePath);
      return true;
    });
  } catch {
    // A file can disappear while the cache is being scanned.
    return false;
  }
}

async function runCleanup(): Promise<void> {
  try {
    const now = Date.now();
    const cacheFiles = (await readdir(CACHE_DIR_PATH)).filter((file) => file.endsWith('.png'));
    let deletedCount = 0;

    for (let i = 0; i < cacheFiles.length; i += CLEANUP_BATCH_SIZE) {
      const batch = cacheFiles.slice(i, i + CLEANUP_BATCH_SIZE);
      const removed = await Promise.all(batch.map((file) => removeExpiredPng(file, now)));
      deletedCount += removed.filter(Boolean).length;
    }

    if (deletedCount > 0) {
      log.info(`Cleaned ${deletedCount} expired icon caches`, { scope: 'iconService' });
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    log.error('Failed to cleanup icon cache', { scope: 'iconService', error });
  }
}

export function initIconService(): void {
  if (isCleanupScheduled) return;
  isCleanupScheduled = true;

  setTimeout(runCleanup, CLEANUP_DELAY);

  log.debug('Icon cache cleanup scheduled (once after 10min)', { scope: 'iconService' });
}
