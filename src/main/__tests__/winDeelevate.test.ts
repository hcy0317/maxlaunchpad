import { spawn } from 'child_process';
import { EventEmitter } from 'events';
import fs from 'fs';
import path from 'path';
import { PassThrough } from 'stream';

import {
  DeelevateCancelledError,
  launchDeelevated,
  resolveWinDeelevateHelperPath,
} from '../launcher/winDeelevate';

jest.mock('child_process', () => ({ ...jest.requireActual('child_process'), spawn: jest.fn() }));

const helperPath = 'helper.exe';
const request = { filePath: 'C:\\应用 程序.exe' };
function mockChild() {
  return Object.assign(new EventEmitter(), {
    stdin: Object.assign(new EventEmitter(), { write: jest.fn(), end: jest.fn() }),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    kill: jest.fn(),
  });
}
let child: ReturnType<typeof mockChild>;

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(fs, 'existsSync').mockReturnValue(true);
  child = mockChild();
  (spawn as unknown as jest.Mock).mockReset().mockReturnValue(child);
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

it('uses only packaged resources unless running the default app', () => {
  const proc = { resourcesPath: path.resolve('resources') } as NodeJS.Process;
  expect(resolveWinDeelevateHelperPath(proc)).toBe(
    path.resolve('resources', 'win-deelevate-launcher.exe'),
  );
  const dev = { ...proc, defaultApp: true };
  expect(resolveWinDeelevateHelperPath(dev, '.webpack/main')).toBe(
    path.resolve('out/win-helper/win-deelevate-launcher.exe'),
  );
});

it.each(['', 'relative/resources'])('rejects non-absolute resourcesPath: %s', (resourcesPath) => {
  expect(resolveWinDeelevateHelperPath({ resourcesPath } as NodeJS.Process, '.webpack/main')).toBe(
    path.resolve('out/win-helper/win-deelevate-launcher.exe'),
  );
});

it('does not spawn a missing helper', async () => {
  jest.mocked(fs.existsSync).mockReturnValue(false);
  await expect(launchDeelevated(request, { helperPath })).rejects.toMatchObject({
    code: 'HELPER_MISSING',
    shouldFallback: true,
  });
  expect(spawn).not.toHaveBeenCalled();
});

it('writes UTF-8 JSON to stdin, absorbs EPIPE and clears the timer on success', async () => {
  const pending = launchDeelevated(request, { helperPath });
  expect(spawn).toHaveBeenCalledWith(helperPath, [], {
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  expect(child.stdin.write).toHaveBeenCalledWith(
    Buffer.from(
      JSON.stringify({ file: request.filePath, arguments: null, workingDirectory: null, show: 1 }) +
        '\n',
      'utf8',
    ),
  );
  expect(child.stdin.end).not.toHaveBeenCalled();
  child.stdout.write('READY\nREADY\n');
  expect(child.stdin.end).toHaveBeenCalledWith(Buffer.from('GO\n'));
  expect(child.stdin.end).toHaveBeenCalledTimes(1);

  child.stdin.emit('error', new Error('EPIPE'));
  child.emit('close', 0);
  await pending;
  jest.advanceTimersByTime(65000);
  expect(child.kill).not.toHaveBeenCalled();
});

it('allows fallback before a complete marker line', async () => {
  const pending = launchDeelevated(request, { helperPath });
  child.stdout.write('NOT_READY\nREADY');
  jest.advanceTimersByTime(3000);
  child.stdout.write('\nREADY\n');
  child.emit('close', 21);
  expect(child.stdin.end.mock.calls).toEqual([[]]);
  expect(child.stdin.write).toHaveBeenCalledTimes(1);
  await expect(pending).rejects.toMatchObject({ code: 'TIMEOUT_PHASE1', shouldFallback: true });
  expect(child.kill).toHaveBeenCalledTimes(1);
});

it('recognizes a fragmented marker and never retries after execution timeout', async () => {
  const pending = launchDeelevated(request, {
    helperPath,
    phase1TimeoutMs: 5,
    phase2TimeoutMs: 50,
  });
  child.stdout.write('REA');
  child.stdout.write('DY\r\n');
  expect(child.stdin.end).toHaveBeenCalledWith(Buffer.from('GO\n'));
  jest.advanceTimersByTime(49);
  expect(child.kill).not.toHaveBeenCalled();
  jest.advanceTimersByTime(1);
  child.emit('close', 20);
  await expect(pending).rejects.toMatchObject({ code: 'TIMEOUT_PHASE2', shouldFallback: false });
  expect(child.kill).toHaveBeenCalledTimes(1);
});

it('never falls back on cancellation even with malformed diagnostics', async () => {
  const pending = launchDeelevated(request, { helperPath });
  child.stderr.write('invalid');
  child.emit('close', 21);
  await expect(pending).rejects.toBeInstanceOf(DeelevateCancelledError);
  await expect(pending).rejects.toMatchObject({ shouldFallback: false });
});

it('preserves the helper diagnostic on COM failure', async () => {
  const pending = launchDeelevated(request, { helperPath });
  const details = { stage: 'find_desktop', hresult: '0x00000001', message: '无桌面' };
  child.stderr.write(JSON.stringify(details));
  child.emit('close', 10);
  await expect(pending).rejects.toMatchObject({ ...details, code: 10, shouldFallback: true });
});

it.each(['', 'bad json', 'null'])('handles incomplete stderr: %s', async (stderr) => {
  const pending = launchDeelevated(request, { helperPath });
  child.stdout.write('READY\n');
  child.stderr.write(stderr);
  child.emit('close', 20);
  await expect(pending).rejects.toMatchObject({ code: 20, shouldFallback: false });
});

it('handles spawn failure without waiting for a timeout', async () => {
  const pending = launchDeelevated(request, { helperPath });
  child.emit('error', new Error('ENOENT'));
  await expect(pending).rejects.toMatchObject({ code: 'HELPER_ERROR', shouldFallback: true });
});

it('sends one UTF-8 line preserving CJK, spaces and quotes', async () => {
  const args = { arguments: '--file "我的 文件"', workingDirectory: 'C:\\工作 目录' };
  const pending = launchDeelevated({ ...request, ...args }, { helperPath });
  expect(child.stdin.write).toHaveBeenCalledWith(
    Buffer.from(`${JSON.stringify({ file: request.filePath, ...args, show: 1 })}\n`, 'utf8'),
  );
  child.stdout.write('READY\n');
  child.emit('close', 0);
  await pending;
});

it.each([null, 11, 20, 21, 22, 99])('never retries close(%s) after GO', async (code) => {
  const pending = launchDeelevated(request, { helperPath });
  child.stdout.write('READY\n');
  child.emit('close', code);
  await expect(pending).rejects.toMatchObject({
    code: code ?? 'HELPER_TERMINATED',
    shouldFallback: false,
  });
  if (code === 21) await expect(pending).rejects.toBeInstanceOf(DeelevateCancelledError);
});

describe.each([false, true])('helper errors with executing=%s', (executing) => {
  it.each(['stdout', 'stderr', 'process'] as const)('settles once on %s error', async (source) => {
    const pending = launchDeelevated(request, { helperPath });
    if (executing) child.stdout.write('READY\n');
    const emitter: EventEmitter = source === 'process' ? child : child[source];
    emitter.emit('error', new Error('disconnect'));
    child.stdout.write('READY\n');
    child.emit('error', new Error('late failure'));
    child.emit('close', 0);
    jest.advanceTimersByTime(65000);
    await expect(pending).rejects.toMatchObject({
      code: 'HELPER_ERROR',
      message: 'disconnect',
      shouldFallback: !executing,
    });
    expect(child.kill).toHaveBeenCalledTimes(1);
  });
});

it('limits helper diagnostics to 64 KiB of raw UTF-8 bytes and preserves split multibyte chunks', async () => {
  const pending = launchDeelevated(request, { helperPath });
  const payload = Buffer.from('汉'.repeat(30000), 'utf8');
  child.stderr.write(payload.subarray(0, 1));
  child.stderr.write(payload.subarray(1));
  child.emit('close', 10);
  const err = await pending.catch((e) => e);
  expect(Buffer.byteLength(err.message, 'utf8')).toBeLessThanOrEqual(65536 + 3);
  expect(err.message.startsWith('汉汉')).toBe(true);
  expect(err.message.length).toBeLessThan(25000);
});

it('ignores READY emitted past the 64 KiB stdout byte cap', async () => {
  const pending = launchDeelevated(request, { helperPath, phase1TimeoutMs: 50 });
  child.stdout.write(Buffer.alloc(65536, 0x78));
  child.stdout.write(Buffer.from('\nREADY\n', 'utf8'));
  expect(child.stdin.end).not.toHaveBeenCalledWith(Buffer.from('GO\n'));
  jest.advanceTimersByTime(50);
  await expect(pending).rejects.toMatchObject({ code: 'TIMEOUT_PHASE1', shouldFallback: true });
});

it('rejects and allows fallback if helper exits 0 before READY', async () => {
  const pending = launchDeelevated(request, { helperPath });
  child.emit('close', 0);
  await expect(pending).rejects.toMatchObject({ code: 0, shouldFallback: true });
});
