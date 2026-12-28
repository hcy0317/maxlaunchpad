import { execFile } from 'child_process';
import path from 'path';

import log from '../logger';

export type WindowsElevationState = 'elevated' | 'standard' | 'unknown';
let elevationPromise: Promise<WindowsElevationState> | undefined;
const ELEVATED_INTEGRITY_RIDS = new Set([12288, 16384, 20480, 28672]);
const STANDARD_INTEGRITY_RIDS = new Set([0, 4096, 8192, 8448]);

export function parseWhoamiGroupsElevation(stdout: string): WindowsElevationState {
  let hasStandard = false;
  for (const match of stdout.matchAll(/\bS-1-16-(\d+)\b/g)) {
    const rid = Number(match[1]);
    if (ELEVATED_INTEGRITY_RIDS.has(rid)) return 'elevated';
    if (STANDARD_INTEGRITY_RIDS.has(rid)) hasStandard = true;
  }
  return hasStandard ? 'standard' : 'unknown';
}

export function parseWhoamiGroupsElevated(stdout: string): boolean {
  return parseWhoamiGroupsElevation(stdout) === 'elevated';
}

async function detectElevation(): Promise<WindowsElevationState> {
  if (process.platform !== 'win32') return 'standard';

  try {
    const stdout = await new Promise<string>((resolve, reject) => {
      execFile(
        path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'whoami.exe'),
        ['/groups'],
        { windowsHide: true, timeout: 5000, encoding: 'utf8', maxBuffer: 1024 * 1024 },
        (error, output) => {
          if (error) reject(error);
          else resolve(output);
        },
      );
    });
    const state = parseWhoamiGroupsElevation(stdout);
    if (state !== 'unknown') return state;
    log.warn('Missing Windows integrity SID in whoami output', { scope: 'launcher' });
  } catch (error) {
    log.warn('Failed to detect Windows elevation status', { scope: 'launcher', error });
  }
  return 'unknown';
}

export function getProcessElevationState(): Promise<WindowsElevationState> {
  if (elevationPromise) return elevationPromise;
  const pending = detectElevation().then((state) => {
    if (state === 'unknown' && elevationPromise === pending) elevationPromise = undefined;
    return state;
  });
  elevationPromise = pending;
  return pending;
}

export async function isProcessElevated(): Promise<boolean> {
  return (await getProcessElevationState()) === 'elevated';
}

export function prewarmWindowsElevationCheck(): void {
  void getProcessElevationState();
}

export function resetElevationCache(): void {
  elevationPromise = undefined;
}
