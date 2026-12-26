import type { ChildProcessWithoutNullStreams } from 'child_process';
import { spawn } from 'child_process';
import type { BrowserWindow } from 'electron';
import { app } from 'electron';
import path from 'path';
import { performance } from 'perf_hooks';
import { createInterface } from 'readline';

import { IPC_CHANNELS } from '../shared/ipcChannels';
import log from './logger';
import { RESOURCES_DIR } from './paths';
import { IS_WINDOWS } from './platform';

type ProcessSample = {
  pid: number;
  creationTime: number;
  type: string;
  pageFaults?: number;
  workingSetBytes?: number;
  privateBytes?: number;
  error?: number | string;
};
type MemorySample = { startedAt: number; endedAt: number; processes: ProcessSample[] };
type Trace = {
  id: string;
  started: number;
  startedAt: number;
  source: string;
  hiddenMs: number | null;
  stages: Record<string, number>;
  calls: { call: string; startMs: number; durationMs: number; outcome: string }[];
  activeCall?: string;
  completionOutcome?: string;
  afterRequestedAt?: number;
  deadlineFiredMs?: number;
  before: MemorySample | null;
  after: MemorySample | null;
  timer: ReturnType<typeof setTimeout>;
};

let sequence = 0;
let hiddenAt: number | null = null;
let sampler: ChildProcessWithoutNullStreams | null = null;
const pending = new Map<string, Trace>();

const diagnosticsEnabled = () => process.env.MAXLAUNCHPAD_SHOW_DIAGNOSTICS === '1';
const elapsed = (started: number) => Math.round((performance.now() - started) * 100) / 100;

export function memoryDelta(before: MemorySample | null, after: MemorySample | null) {
  if (!before || !after || after.startedAt <= before.endedAt) return null;
  return after.processes.map((current) => {
    const previous = before.processes.find(
      (item) => item.pid === current.pid && item.creationTime === current.creationTime,
    );
    const valid = previous && previous.error === undefined && current.error === undefined;
    return {
      pid: current.pid,
      type: current.type,
      pageFaultDelta:
        valid && previous.pageFaults !== undefined && current.pageFaults !== undefined
          ? (current.pageFaults - previous.pageFaults + 0x100000000) % 0x100000000
          : null,
      workingSetDeltaBytes:
        valid && previous.workingSetBytes !== undefined && current.workingSetBytes !== undefined
          ? current.workingSetBytes - previous.workingSetBytes
          : null,
      error: current.error,
    };
  });
}

function finish(trace: Trace, outcome: string): void {
  clearTimeout(trace.timer);
  pending.delete(trace.id);
  log.info('Window show diagnostic', {
    schema: 'window-show.v2',
    scope: 'window-show',
    traceId: trace.id,
    source: trace.source,
    startedAt: trace.startedAt,
    hiddenMs: trace.hiddenMs,
    outcome,
    elapsedMs: elapsed(trace.started),
    stagesMs: trace.stages,
    calls: trace.calls,
    activeCall: trace.activeCall,
    deadlineFiredMs: trace.deadlineFiredMs,
    deadlineOverrunMs:
      trace.deadlineFiredMs === undefined ? null : Math.max(0, trace.deadlineFiredMs - 5000),
    afterRequestedAt: trace.afterRequestedAt,
    before: trace.before,
    after: trace.after,
    baselineAgeMs: trace.before ? trace.startedAt - trace.before.endedAt : null,
    memoryDelta: memoryDelta(trace.before, trace.after),
    // Counts include soft and hard faults. This is not disk I/O evidence.
    pageFaultKind: 'total-soft-and-hard',
    frameEvidence: 'double-raf-not-presentation',
  });
}

function requestAfterSample(trace: Trace, outcome: string): void {
  if (trace.completionOutcome) return;
  trace.completionOutcome = outcome;
  clearTimeout(trace.timer);
  trace.afterRequestedAt = Date.now();
  if (!sampler || sampler.stdin.destroyed) {
    finish(trace, `${outcome}-memory-unavailable`);
    return;
  }
  sampler.stdin.write(`${JSON.stringify({ traceId: trace.id, phase: 'after' })}\n`);
  trace.timer = setTimeout(() => finish(trace, `${outcome}-memory-timeout`), 5000);
}

// Measure only the invocation; log once at completion to avoid synchronous log I/O
// changing the timing of each native getter or setter. Preserve results/exceptions.
export function measureShowCall<T>(id: string | undefined, call: string, invoke: () => T): T {
  const trace = id ? pending.get(id) : undefined;
  if (!trace) return invoke();
  const start = performance.now();
  const previousCall = trace.activeCall;
  trace.activeCall = call;
  let outcome = 'returned';
  try {
    return invoke();
  } catch (error) {
    outcome = 'threw';
    throw error;
  } finally {
    trace.calls.push({
      call,
      startMs: Math.round((start - trace.started) * 100) / 100,
      durationMs: elapsed(start),
      outcome,
    });
    trace.activeCall = previousCall;
  }
}

export function discardShowTrace(id: string | undefined): void {
  if (!id) return;
  const trace = pending.get(id);
  if (trace) {
    clearTimeout(trace.timer);
    pending.delete(id);
  }
}

export function beginShowTrace(source: string, started?: number): string | undefined {
  if (!diagnosticsEnabled()) return undefined;
  const id = `${process.pid}-${++sequence}`;
  const trace: Trace = {
    id,
    started: started ?? performance.now(),
    startedAt: Date.now(),
    source,
    hiddenMs: hiddenAt === null ? null : elapsed(hiddenAt),
    stages: {},
    calls: [],
    before: null,
    after: null,
    timer: setTimeout(() => {
      if (pending.has(id)) {
        trace.deadlineFiredMs = elapsed(trace.started);
        requestAfterSample(trace, 'show-timeout');
      }
    }, 5000),
  };
  // Bound retention if callers repeatedly request show without renderer replies.
  if (pending.size >= 8) finish(pending.values().next().value!, 'superseded');
  pending.set(id, trace);
  sampler?.stdin.write(
    `${JSON.stringify({ traceId: id, phase: 'before', requestedAt: trace.startedAt })}\n`,
  );
  return id;
}

export function markShowTrace(id: string | undefined, stage: string): void {
  if (!id) return;
  const trace = pending.get(id);
  if (trace) trace.stages[stage] = elapsed(trace.started);
}

export function attachShowDiagnostics(win: BrowserWindow): void {
  if (!diagnosticsEnabled()) return;

  win.on('hide', () => {
    hiddenAt = performance.now();
  });
  win.on('show', () => {
    const id = Array.from(pending.keys()).pop();
    if (id) markShowTrace(id, 'nativeShowEvent');
  });
  win.webContents.on('ipc-message', (event, channel, id: unknown, stage: unknown) => {
    if (
      event.senderFrame !== win.webContents.mainFrame ||
      channel !== IPC_CHANNELS.WINDOW_SHOW_TRACE ||
      typeof id !== 'string' ||
      !pending.has(id) ||
      (stage !== 'preloadReceived' && stage !== 'rendererHandled' && stage !== 'doubleRaf')
    )
      return;
    markShowTrace(id, stage);
    if (stage === 'doubleRaf') {
      const trace = pending.get(id)!;
      requestAfterSample(trace, 'frame-reported');
    }
  });
  win.on('closed', () => {
    for (const trace of pending.values()) finish(trace, 'window-closed');
    sampler?.stdin.end();
    sampler?.kill();
    sampler = null;
  });
  if (!IS_WINDOWS) return;
  log.info('Window show diagnostics enabled', {
    scope: 'window-show',
    version: app.getVersion(),
    samplerIntervalMs: 250,
  });
  // Native Windows counts are not exposed by Node resourceUsage. Keep sampling
  // out of the show callback so querying memory doesn't create the measured stall.
  const child = spawn(
    path.join(
      process.env.SystemRoot ?? 'C:\\Windows',
      'System32',
      'WindowsPowerShell',
      'v1.0',
      'powershell.exe',
    ),
    [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      path.join(RESOURCES_DIR, 'show-memory-sampler.ps1'),
      '-OwnerId',
      String(process.pid),
    ],
    { windowsHide: true, stdio: 'pipe' },
  );
  sampler = child;
  const updateTargets = () => {
    if (!child.stdin.destroyed)
      child.stdin.write(
        `${JSON.stringify({
          targets: app
            .getAppMetrics()
            .map(({ pid, creationTime, type }) => ({ pid, creationTime, type })),
        })}\n`,
      );
  };
  win.webContents.on('did-finish-load', updateTargets);
  updateTargets();
  for (const trace of pending.values()) {
    child.stdin.write(
      `${JSON.stringify({ traceId: trace.id, phase: 'before', requestedAt: trace.startedAt })}\n`,
    );
  }
  const lines = createInterface({ input: child.stdout });
  lines.on('line', (line) => {
    try {
      const message = JSON.parse(line) as {
        traceId: string;
        phase: string;
        sample: MemorySample | null;
      };
      const trace = pending.get(message.traceId);
      if (!trace) return;
      const sample = message.sample;
      if (!sample) return;
      if (
        !Array.isArray(sample.processes) ||
        !Number.isFinite(sample.startedAt) ||
        !Number.isFinite(sample.endedAt)
      )
        return;
      if (message.phase === 'before' && sample.endedAt <= trace.startedAt) trace.before = sample;
      if (
        message.phase === 'after' &&
        trace.completionOutcome &&
        trace.afterRequestedAt !== undefined &&
        sample.startedAt >= trace.afterRequestedAt
      ) {
        trace.after = sample;
        finish(trace, trace.completionOutcome);
        updateTargets();
      }
    } catch {
      /* Non-JSON helper output must not interrupt show. */
    }
  });
  child.stderr.on('data', (data: Buffer) =>
    log.warn('Window memory sampler error', {
      scope: 'window-show',
      error: data.toString().slice(0, 1000),
    }),
  );
  child.stdin.on('error', (error) =>
    log.warn('Window memory sampler input unavailable', {
      scope: 'window-show',
      error: error.message,
    }),
  );
  child.on('error', (error) =>
    log.warn('Window memory sampler unavailable', { scope: 'window-show', error: error.message }),
  );
  child.on('close', (code) => {
    lines.close();
    if (sampler === child) {
      sampler = null;
    }
    log.info('Window memory sampler stopped', { scope: 'window-show', code });
  });
}
