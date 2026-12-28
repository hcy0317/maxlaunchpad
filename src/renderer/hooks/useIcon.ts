import { initials } from '@dicebear/collection';
import { createAvatar } from '@dicebear/core';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { FUNCTION_KEYS, LETTER_KEYS, NUM_KEYS } from '../../shared/constants';
import type { KeyConfig } from '../../shared/types';
import { getBasename, getCacheKey, isHttpUrl } from '../../shared/utils';

// Keep at most one full keyboard's worth of local icons across profile changes.
const MAX_CACHED_ICONS = FUNCTION_KEYS.length + LETTER_KEYS.length * NUM_KEYS.length;
const iconCache = new Map<string, string>();
const pendingIcons = new Map<string, Promise<string | null>>();
type IconResult = { cacheKey: string; value: string };

function generateFallbackIcon(filePath: string): string {
  const basename = getBasename(filePath) || 'App';
  const avatar = createAvatar(initials, { seed: basename });
  return avatar.toDataUri();
}

/**
 * Resolves the icon logic for direct URLs synchronously.
 * Handles the special case of fetching Google Favicons for raw URLs.
 */
function resolveDirectIcon(keyConfig: KeyConfig): string | null {
  const { filePath, iconPath } = keyConfig;
  const targetPath = iconPath || filePath;

  if (targetPath.startsWith('data:')) {
    return targetPath;
  }

  if (isHttpUrl(targetPath)) {
    // If no custom icon path is provided and the file path itself is a URL,
    // try to fetch the favicon from Google's service.
    if (!iconPath && isHttpUrl(filePath)) {
      try {
        const url = new URL(filePath);
        const domain = url.hostname || url.host || filePath;
        return `https://www.google.com/s2/favicons?sz=96&domain_url=${encodeURIComponent(domain)}`;
      } catch {
        return targetPath;
      }
    }
    // Otherwise use the provided icon path or the file path directly
    return targetPath;
  }
  return null;
}

function cacheIcon(cacheKey: string, value: string): string {
  if (iconCache.size >= MAX_CACHED_ICONS) {
    const oldest = iconCache.keys().next().value;
    if (oldest !== undefined) iconCache.delete(oldest);
  }
  iconCache.set(cacheKey, value);
  return value;
}

async function fetchLocalIcon(keyConfig: KeyConfig, cacheKey: string): Promise<string | null> {
  try {
    const { dataUrl } = await window.electronAPI.getIcon(keyConfig);
    if (dataUrl) return cacheIcon(cacheKey, dataUrl);
  } catch {
    // A rejected IPC call uses the same fallback as an unsuccessful extraction.
  }
  return null;
}

function loadLocalIcon(keyConfig: KeyConfig, cacheKey: string): Promise<string | null> {
  // Another component can finish loading between this key's render and its effect.
  const cached = iconCache.get(cacheKey);
  if (cached) return Promise.resolve(cached);
  const pending = pendingIcons.get(cacheKey);
  if (pending) return pending;

  const request = fetchLocalIcon(keyConfig, cacheKey).finally(() => pendingIcons.delete(cacheKey));
  pendingIcons.set(cacheKey, request);
  return request;
}

/** A hidden key may finish fading out its current icon, but never starts a new request. */
export function useIcon(keyConfig: KeyConfig | undefined, enabled = true): string | null {
  const cacheKey = useMemo(() => (keyConfig ? getCacheKey(keyConfig) : null), [keyConfig]);
  const ready = useMemo(() => {
    if (!enabled || !keyConfig || !cacheKey) return null;
    const value = resolveDirectIcon(keyConfig) ?? iconCache.get(cacheKey);
    return value ? { cacheKey, value } : null;
  }, [cacheKey, enabled, keyConfig]);
  const [loaded, setLoaded] = useState<IconResult | null>(null);
  const icon = ready ?? (loaded?.cacheKey === cacheKey ? loaded : null);
  const displayed = useRef<IconResult | null>(null);

  // Retain only an icon this button has actually displayed. Ready sources are
  // derived during render and don't need an extra commit to start a fade later.
  useLayoutEffect(() => {
    if (enabled) displayed.current = icon;
    else if (displayed.current?.cacheKey !== cacheKey) displayed.current = null;
  }, [enabled, cacheKey, icon]);

  useEffect(() => {
    if (!enabled || !keyConfig || !cacheKey || icon) return;

    let active = true;
    void loadLocalIcon(keyConfig, cacheKey).then((result) => {
      if (!active) return;
      // A transient miss after every consumer left must not poison later visits.
      const value =
        result ??
        iconCache.get(cacheKey) ??
        cacheIcon(cacheKey, generateFallbackIcon(keyConfig.filePath));
      setLoaded({ cacheKey, value });
    });
    return () => {
      active = false;
    };
  }, [cacheKey, enabled, icon, keyConfig]);

  if (enabled) return icon?.value ?? null;
  return displayed.current?.cacheKey === cacheKey ? displayed.current.value : null;
}
