import { EventEmitter } from 'events';

const mockInfo = jest.fn();
const mockChild = Object.assign(new EventEmitter(), {
  stdin: Object.assign(new EventEmitter(), { write: jest.fn(), end: jest.fn(), destroyed: false }),
  stdout: new EventEmitter(),
  stderr: new EventEmitter(),
  kill: jest.fn(),
});
const mockLineReader = Object.assign(new EventEmitter(), { close: jest.fn() });
jest.mock('child_process', () => ({ spawn: jest.fn(() => mockChild) }));
jest.mock('readline', () => ({ createInterface: jest.fn(() => mockLineReader) }));
jest.mock('electron', () => ({
  app: { getAppMetrics: jest.fn(() => []), getVersion: () => 'test' },
}));
jest.mock('../platform', () => ({ IS_WINDOWS: true }));
jest.mock('../paths', () => ({ RESOURCES_DIR: 'resources' }));
jest.mock('../logger', () => ({ info: mockInfo, warn: jest.fn() }));
jest.mock('perf_hooks', () => ({ performance: { now: () => Date.now() } }));

import { spawn } from 'child_process';
import type { BrowserWindow } from 'electron';

import { IPC_CHANNELS } from '../../shared/ipcChannels';
import {
  attachShowDiagnostics,
  beginShowTrace,
  discardShowTrace,
  markShowTrace,
  measureShowCall,
  memoryDelta,
} from '../showDiagnostics';

const sample = (faults: number, working = 100, creationTime = 1) => ({
  startedAt: Date.now() - 300,
  endedAt: Date.now() - 290,
  processes: [{ pid: 1, creationTime, type: 'Tab', pageFaults: faults, workingSetBytes: working }],
});

describe('show diagnostics', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.replaceProperty(process, 'env', { ...process.env, MAXLAUNCHPAD_SHOW_DIAGNOSTICS: '1' });
    jest.clearAllMocks();
  });
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('skips window listeners, sampling and tracing by default', () => {
    delete process.env.MAXLAUNCHPAD_SHOW_DIAGNOSTICS;
    const win = Object.assign(new EventEmitter(), { webContents: new EventEmitter() });
    attachShowDiagnostics(win as unknown as BrowserWindow);

    expect(win.eventNames()).toEqual([]);
    expect(win.webContents.eventNames()).toEqual([]);
    expect(spawn).not.toHaveBeenCalled();
    const id = beginShowTrace('hotkey');
    expect(id).toBeUndefined();
    expect(measureShowCall(id, 'window.show', () => 42)).toBe(42);
    expect(jest.getTimerCount()).toBe(0);
    expect(mockInfo).not.toHaveBeenCalled();
  });

  it('calculates per-process deltas and rejects replaced or unavailable baselines', () => {
    const before = sample(10);
    const after = { ...sample(17, 150), startedAt: Date.now(), endedAt: Date.now() + 1 };
    expect(memoryDelta(before, after)?.[0]).toMatchObject({
      pageFaultDelta: 7,
      workingSetDeltaBytes: 50,
    });
    after.processes[0].creationTime = 2;
    expect(memoryDelta(before, after)?.[0].pageFaultDelta).toBeNull();
    expect(memoryDelta(null, after)).toBeNull();
    expect(memoryDelta(before, before)).toBeNull();
    expect(
      memoryDelta(before, { ...after, processes: [{ ...before.processes[0], error: 5 }] })?.[0]
        .pageFaultDelta,
    ).toBeNull();
    expect(
      memoryDelta(
        { ...before, processes: [{ ...before.processes[0], pageFaults: 0xffffffff }] },
        { ...after, processes: [{ ...before.processes[0], pageFaults: 2 }] },
      )?.[0].pageFaultDelta,
    ).toBe(3);
  });

  it('correlates stages with a post-frame memory sample and ignores foreign replies', () => {
    const mainFrame = {};
    const contents = Object.assign(new EventEmitter(), { mainFrame });
    const win = Object.assign(new EventEmitter(), { webContents: contents });
    attachShowDiagnostics(win as unknown as BrowserWindow);
    expect(spawn).toHaveBeenCalledTimes(1);
    mockInfo.mockClear();
    const id = beginShowTrace('hotkey');
    mockLineReader.emit(
      'line',
      JSON.stringify({ traceId: id, phase: 'before', sample: sample(10) }),
    );
    markShowTrace(id, 'showReturned');
    contents.emit(
      'ipc-message',
      { senderFrame: {} },
      IPC_CHANNELS.WINDOW_SHOW_TRACE,
      id,
      'doubleRaf',
    );
    expect(mockInfo).not.toHaveBeenCalled();
    contents.emit(
      'ipc-message',
      { senderFrame: mainFrame },
      IPC_CHANNELS.WINDOW_SHOW_TRACE,
      id,
      'rendererHandled',
    );
    contents.emit(
      'ipc-message',
      { senderFrame: mainFrame },
      IPC_CHANNELS.WINDOW_SHOW_TRACE,
      id,
      'doubleRaf',
    );
    mockLineReader.emit(
      'line',
      JSON.stringify({
        traceId: id,
        phase: 'after',
        sample: { ...sample(30, 200), startedAt: Date.now(), endedAt: Date.now() + 1 },
      }),
    );
    expect(mockInfo).toHaveBeenCalledWith(
      'Window show diagnostic',
      expect.objectContaining({
        traceId: id,
        outcome: 'frame-reported',
        stagesMs: expect.objectContaining({
          showReturned: expect.any(Number),
          rendererHandled: expect.any(Number),
        }),
        memoryDelta: [expect.objectContaining({ pageFaultDelta: 20, workingSetDeltaBytes: 100 })],
      }),
    );
    win.emit('closed');
    mockChild.emit('close', 0);
  });

  it('records a timeout with completed stages instead of losing an unresponsive renderer', () => {
    const mainFrame = {};
    const contents = Object.assign(new EventEmitter(), { mainFrame });
    const win = Object.assign(new EventEmitter(), { webContents: contents });
    attachShowDiagnostics(win as unknown as BrowserWindow);
    mockInfo.mockClear();
    const id = beginShowTrace('hotkey');
    mockLineReader.emit(
      'line',
      JSON.stringify({ traceId: id, phase: 'before', sample: sample(10) }),
    );
    markShowTrace(id, 'ipcSent');
    jest.advanceTimersByTime(5000);
    expect(mockInfo).not.toHaveBeenCalled();
    expect(mockChild.stdin.write).toHaveBeenCalledWith(
      `${JSON.stringify({ traceId: id, phase: 'after' })}\n`,
    );
    // A late renderer reply must not relabel a deadline failure as a normal frame.
    contents.emit(
      'ipc-message',
      { senderFrame: mainFrame },
      IPC_CHANNELS.WINDOW_SHOW_TRACE,
      id,
      'doubleRaf',
    );
    mockLineReader.emit(
      'line',
      JSON.stringify({ traceId: id, phase: 'after', sample: sample(40, 200) }),
    );
    expect(mockInfo).not.toHaveBeenCalled(); // stale sample precedes timeout request
    mockLineReader.emit(
      'line',
      JSON.stringify({
        traceId: id,
        phase: 'after',
        sample: { ...sample(40, 200), startedAt: Date.now(), endedAt: Date.now() + 1 },
      }),
    );
    expect(mockInfo).toHaveBeenCalledWith(
      'Window show diagnostic',
      expect.objectContaining({
        traceId: id,
        outcome: 'show-timeout',
        deadlineFiredMs: 5000,
        after: expect.any(Object),
        memoryDelta: [expect.objectContaining({ pageFaultDelta: 30 })],
        stagesMs: expect.objectContaining({ ipcSent: expect.any(Number) }),
      }),
    );
    win.emit('closed');
    mockChild.emit('close', 0);
  });

  it('bounds the wait when the sampler never returns an after sample', () => {
    const contents = Object.assign(new EventEmitter(), { mainFrame: {} });
    const win = Object.assign(new EventEmitter(), { webContents: contents });
    attachShowDiagnostics(win as unknown as BrowserWindow);
    mockInfo.mockClear();
    const id = beginShowTrace('hotkey');
    jest.advanceTimersByTime(10000);
    expect(mockInfo).toHaveBeenCalledWith(
      'Window show diagnostic',
      expect.objectContaining({ traceId: id, outcome: 'show-timeout-memory-timeout', after: null }),
    );
    win.emit('closed');
    mockChild.emit('close', 0);
  });

  it('preserves results and exceptions while measuring each native invocation', () => {
    const id = beginShowTrace('app');
    const value = {};
    const getter = jest.fn(() => {
      jest.advanceTimersByTime(125);
      return value;
    });
    expect(measureShowCall(id, 'restore.webContents.getZoomFactor', getter)).toBe(value);
    const failure = new Error('native failure');
    expect(() =>
      measureShowCall(id, 'window.show', () => {
        throw failure;
      }),
    ).toThrow(failure);
    jest.advanceTimersByTime(5000);
    expect(mockInfo).toHaveBeenCalledWith(
      'Window show diagnostic',
      expect.objectContaining({
        traceId: id,
        outcome: 'show-timeout-memory-unavailable',
        calls: [
          {
            call: 'restore.webContents.getZoomFactor',
            startMs: 0,
            durationMs: 125,
            outcome: 'returned',
          },
          { call: 'window.show', startMs: 125, durationMs: 0, outcome: 'threw' },
        ],
      }),
    );
    expect(getter).toHaveBeenCalledTimes(1);
  });

  it('discards visibility probes when the hotkey hides an already visible window', () => {
    const id = beginShowTrace('hotkey');
    discardShowTrace(id);
    jest.advanceTimersByTime(10000);
    expect(mockInfo).not.toHaveBeenCalled();
  });
});
