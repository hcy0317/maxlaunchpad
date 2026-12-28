import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';

type ElectronProcess = NodeJS.Process & { resourcesPath?: string; defaultApp?: boolean };

export function resolveWinDeelevateHelperPath(
  proc: ElectronProcess = process,
  baseDir: string = __dirname,
): string {
  if (
    typeof proc.resourcesPath === 'string' &&
    path.isAbsolute(proc.resourcesPath) &&
    !proc.defaultApp
  ) {
    return path.join(proc.resourcesPath, 'win-deelevate-launcher.exe');
  }
  return path.resolve(baseDir, '../../out/win-helper/win-deelevate-launcher.exe');
}

export class DeelevateError extends Error {
  constructor(
    message: string,
    readonly code: string | number,
    readonly shouldFallback: boolean,
    readonly stage?: string,
    readonly hresult?: string,
  ) {
    super(message);
    this.name = 'DeelevateError';
  }
}

export class DeelevateCancelledError extends DeelevateError {
  constructor(message = 'Launch cancelled', stage?: string, hresult?: string) {
    super(message, 21, false, stage, hresult);
    this.name = 'DeelevateCancelledError';
  }
}

function exitError(code: number | null, stderr: string, executing: boolean): DeelevateError {
  let details: { message?: string; stage?: string; hresult?: string } = {};
  try {
    details = JSON.parse(stderr) ?? {};
  } catch {
    // A crashed helper may not have written a complete diagnostic.
  }
  const { message, stage, hresult } = details;
  if (code === 21) return new DeelevateCancelledError(message, stage, hresult);
  return new DeelevateError(
    message || stderr.trim() || `Windows helper exited with code ${code}`,
    code ?? 'HELPER_TERMINATED',
    !executing,
    stage,
    hresult,
  );
}

export async function launchDeelevated(
  request: { filePath: string; arguments?: string; workingDirectory?: string },
  options: { helperPath?: string; phase1TimeoutMs?: number; phase2TimeoutMs?: number } = {},
): Promise<void> {
  const helperPath = options.helperPath ?? resolveWinDeelevateHelperPath();
  if (!fs.existsSync(helperPath)) {
    throw new DeelevateError(`Missing Windows helper: ${helperPath}`, 'HELPER_MISSING', true);
  }

  return new Promise<void>((resolve, reject) => {
    const proc = spawn(helperPath, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let executing = false;
    let settled = false;
    let timer = setTimeout(timeout, options.phase1TimeoutMs ?? 3000);

    const maxBytes = 64 * 1024;
    const stdoutChunks: Buffer[] = [];
    let stdoutBytes = 0;
    const stderrChunks: Buffer[] = [];
    let stderrBytes = 0;

    function appendBounded(chunks: Buffer[], total: number, data: Buffer | string): number {
      const remaining = maxBytes - total;
      if (remaining <= 0) return total;
      const buf = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8');
      const slice = buf.length > remaining ? buf.subarray(0, remaining) : buf;
      chunks.push(slice);
      return total + slice.length;
    }

    function settle(fn: () => void) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    }

    function killHelper() {
      try {
        proc.stdin.end();
      } catch {
        // The pipe may already be closed.
      }
      try {
        proc.kill();
      } catch {
        // The helper may already have exited.
      }
    }

    function timeout() {
      settle(() => {
        killHelper();
        const code = executing ? 'TIMEOUT_PHASE2' : 'TIMEOUT_PHASE1';
        reject(new DeelevateError('Windows helper timed out', code, !executing));
      });
    }

    function onStreamError(error: Error) {
      settle(() => {
        killHelper();
        reject(new DeelevateError(error.message, 'HELPER_ERROR', !executing));
      });
    }

    proc.on('error', onStreamError);
    proc.stdout.on('error', onStreamError);
    proc.stderr.on('error', onStreamError);
    proc.stdin.on('error', () => {});
    proc.stdout.on('data', (data) => {
      if (settled || executing) return;
      if (stdoutBytes >= maxBytes) return;
      stdoutBytes = appendBounded(stdoutChunks, stdoutBytes, data);
      if (/(?:^|\n)READY\r?\n/.test(Buffer.concat(stdoutChunks).toString('utf8'))) {
        // From here on, Explorer may launch the target even if the helper disconnects.
        executing = true;
        clearTimeout(timer);
        timer = setTimeout(timeout, options.phase2TimeoutMs ?? 60000);
        try {
          proc.stdin.end(Buffer.from('GO\n', 'utf8'));
        } catch (error) {
          onStreamError(error as Error);
        }
      }
    });
    proc.stderr.on('data', (data) => {
      if (settled) return;
      stderrBytes = appendBounded(stderrChunks, stderrBytes, data);
    });
    proc.on('close', (code) => {
      settle(() => {
        if (code === 0 && executing) resolve();
        else reject(exitError(code, Buffer.concat(stderrChunks).toString('utf8'), executing));
      });
    });
    const payload = {
      file: request.filePath,
      arguments: request.arguments ?? null,
      workingDirectory: request.workingDirectory ?? null,
      show: 1,
    };
    try {
      proc.stdin.write(Buffer.from(`${JSON.stringify(payload)}\n`, 'utf8'));
    } catch (error) {
      onStreamError(error as Error);
    }
  });
}
