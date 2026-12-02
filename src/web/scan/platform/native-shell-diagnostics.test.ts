import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../lib/errors.ts';
import { createDiagnosticsForwarder } from './native-shell-diagnostics.ts';

const report = { id: 'c1', kind: 'anr' as const, at: 5, appVersion: '1.2', os: 'a14', detail: 'x' };

afterEach(() => vi.restoreAllMocks());

describe('crash report forwarder', () => {
  it('posts the reports and acknowledges their ids', async () => {
    const post = vi.fn().mockResolvedValue(undefined);
    const ack = vi.fn();
    expect(await createDiagnosticsForwarder(post, ack)([report])).toBe(true);
    expect(post).toHaveBeenCalledWith({ reports: [report] });
    expect(ack).toHaveBeenCalledWith(['c1']);
  });

  it('tolerates a 404 and keeps the reports with the shell', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const post = vi.fn().mockRejectedValue(new ApiError({ status: 404, code: 'NOT_FOUND' }));
    const ack = vi.fn();
    expect(await createDiagnosticsForwarder(post, ack)([report])).toBe(false);
    expect(ack).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith('scan.native_diagnostics_unavailable');
  });

  it('logs a code for any other failure and does not acknowledge', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const ack = vi.fn();
    const forward = createDiagnosticsForwarder(vi.fn().mockRejectedValue(new Error('x')), ack);
    expect(await forward([report])).toBe(false);
    expect(ack).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith('scan.native_diagnostics_failed');
  });

  it('does not post an empty or invalid batch', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const post = vi.fn();
    const forward = createDiagnosticsForwarder(post, vi.fn());
    expect(await forward([])).toBe(false);
    expect(await forward([{ ...report, detail: 'https://x.example/?t=1' }])).toBe(false);
    expect(post).not.toHaveBeenCalled();
  });

  it('sends one batch at a time', async () => {
    let release = () => {};
    const post = vi.fn(() => new Promise<void>((r) => (release = r)));
    const forward = createDiagnosticsForwarder(post, vi.fn());
    const first = forward([report]);
    expect(await forward([report])).toBe(false);
    release();
    await first;
    expect(post).toHaveBeenCalledTimes(1);
  });
});
