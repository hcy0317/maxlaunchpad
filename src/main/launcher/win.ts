import { spawn } from 'child_process';

import { KeyConfig } from '../../shared/types';
import log from '../logger';
import { escapePS } from '../utils/powershell';
import { execCommand, parseArguments } from './common';
import { DeelevateCancelledError, DeelevateError, launchDeelevated } from './winDeelevate';
import { getProcessElevationState } from './winElevation';

/**
 * Launch a program as admin using PowerShell Start-Process -Verb RunAs.
 * Uses a simple spawn without detached mode to ensure UAC works correctly.
 */
function launchAsAdmin(filePath: string, args: string[], cwd?: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const escapedFilePath = escapePS(filePath);
    let psCommand = `Start-Process -FilePath '${escapedFilePath}' -Verb RunAs`;
    if (args.length > 0) {
      const escapedArgs = args.map((arg) => escapePS(arg)).join("','");
      psCommand = `Start-Process -FilePath '${escapedFilePath}' -ArgumentList '${escapedArgs}' -Verb RunAs`;
    }
    if (cwd) {
      psCommand += ` -WorkingDirectory '${escapePS(cwd)}'`;
    }

    // ShellExecute inherits the helper's scheduling class, including for RunAs.
    // Normalize the helper before it creates the GUI process; raising it afterwards races startup.
    psCommand = `[System.Diagnostics.Process]::GetCurrentProcess().PriorityClass = 'Normal'; ${psCommand}`;

    const proc = spawn('powershell', ['-NoProfile', '-Command', psCommand], {
      stdio: 'ignore',
      windowsHide: true,
    });

    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code === 0 || code === null) {
        resolve();
      } else {
        reject(new Error(`PowerShell exited with code ${code}`));
      }
    });
  });
}

function launchDirect(filePath: string, args: string[], cwd?: string): Promise<void> {
  // Let spawn quote paths; START otherwise inherits the background launcher priority.
  return execCommand('cmd', ['/c', 'start', '', '/normal', filePath, ...args], { cwd });
}

export async function launch(keyConfig: KeyConfig): Promise<void> {
  const rawArgs = keyConfig.arguments?.trim() || undefined;
  const parsedArgs = rawArgs ? parseArguments(rawArgs) : [];
  const cwd = keyConfig.workingDirectory?.trim() || undefined;
  const { filePath } = keyConfig;

  if (keyConfig.runAsAdmin) return launchAsAdmin(filePath, parsedArgs, cwd);
  const elevationState = await getProcessElevationState();
  if (elevationState === 'standard') return launchDirect(filePath, parsedArgs, cwd);

  try {
    await launchDeelevated({ filePath, arguments: rawArgs, workingDirectory: cwd });
  } catch (error) {
    const context = { scope: 'launcher', filePath, error };
    if (error instanceof DeelevateCancelledError) {
      log.info('Launch cancelled by user', context);
      throw error;
    }
    if (error instanceof DeelevateError && !error.shouldFallback) {
      log.warn('Explorer launch outcome unknown; not retrying', context);
      throw error;
    }
    log.warn(
      'Failed to de-elevate launch via Explorer COM; falling back to direct launch',
      context,
    );
    await launchDirect(filePath, parsedArgs, cwd);
  }
}
