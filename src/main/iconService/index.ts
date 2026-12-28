import crypto from 'crypto';
import { app, NativeImage, nativeImage } from 'electron';
import path from 'path';

import type { KeyConfig } from '../../shared/types';
import { getCacheKey } from '../../shared/utils';
import log from '../logger';
import { CACHE_DIR_PATH } from '../paths';
import { IS_LINUX, IS_MAC, IS_WINDOWS } from '../platform';
import { initIconService, isImageFile, readCachedPng, writeCachedPng } from './common';
import { extractIcon as extractLinux } from './linux';
import { extractIcon as extractMac } from './mac';
import { extractIcon as extractWin } from './win';

export { initIconService };

const pendingIcons = new Map<string, Promise<string | null>>();

async function extractIcon(keyConfig: KeyConfig): Promise<NativeImage | null> {
  if (keyConfig.iconPath && isImageFile(keyConfig.iconPath)) {
    const icon = nativeImage.createFromPath(keyConfig.iconPath);
    if (!icon.isEmpty()) {
      return icon;
    }
  }

  if (IS_MAC) {
    return extractMac(keyConfig);
  }

  if (IS_WINDOWS) {
    return extractWin(keyConfig);
  }

  if (IS_LINUX) {
    return extractLinux(keyConfig);
  }

  // Fallback for unknown platform
  const targetPath = keyConfig.iconPath || keyConfig.filePath;
  return app.getFileIcon(targetPath, { size: 'large' });
}

export async function getIcon(keyConfig: KeyConfig): Promise<string | null> {
  const { filePath, iconPath } = keyConfig;
  const targetPath = iconPath || filePath;

  if (!targetPath || typeof targetPath !== 'string') {
    return null;
  }

  const source = getCacheKey(keyConfig);
  const pending = pendingIcons.get(source);
  if (pending) return pending;

  const request = resolveIcon(keyConfig, source).finally(() => pendingIcons.delete(source));
  pendingIcons.set(source, request);
  return request;
}

async function resolveIcon(keyConfig: KeyConfig, source: string): Promise<string | null> {
  const cacheKey = crypto.createHash('md5').update(source).digest('hex');
  const cachePath = path.join(CACHE_DIR_PATH, `${cacheKey}.png`);

  try {
    let png = await readCachedPng(cachePath);
    if (!png) {
      const icon = await extractIcon(keyConfig);
      if (!icon || icon.isEmpty()) return null;
      png = icon.toPNG();
      if (!png.length) return null;
      await writeCachedPng(cachePath, png);
    }
    // The same PNG bytes serve both disk and IPC, avoiding a second native encode.
    return `data:image/png;base64,${png.toString('base64')}`;
  } catch (error) {
    log.error('Failed to extract icon', { scope: 'iconService', keyConfig, error });
    return null;
  }
}
