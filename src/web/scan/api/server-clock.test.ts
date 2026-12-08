import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { noteServerDate, resetServerClock, serverNow } from './server-clock.ts';

const res = (date?: string, extra: Record<string, string> = {}) => ({
  headers: new Headers({ ...(date ? { date } : {}), ...extra }),
});

describe('server clock', () => {
  // Date.now() would otherwise tick between serverNow() and the comparison.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.UTC(2026, 11, 4, 12, 0, 0));
  });
  afterEach(() => {
    vi.useRealTimers();
    resetServerClock();
  });

  it('shifts the device clock by the Date header', () => {
    const at = Date.UTC(2026, 11, 4, 12, 0, 0);
    noteServerDate(res(new Date(at + 90_000).toUTCString()), at);
    expect(serverNow() - Date.now()).toBe(90_000);
  });

  it('keeps the offset when the header is missing or bad', () => {
    const at = Date.UTC(2026, 11, 4, 12, 0, 0);
    noteServerDate(res(new Date(at - 30_000).toUTCString()), at);
    noteServerDate(res(), at);
    noteServerDate(res('nope'), at);
    expect(serverNow() - Date.now()).toBe(-30_000);
  });

  it('ignores a cached answer, whose Date is old', () => {
    const at = Date.UTC(2026, 11, 4, 12, 0, 0);
    noteServerDate(res(new Date(at + 5_000).toUTCString()), at);
    noteServerDate(res(new Date(at - 3_600_000).toUTCString(), { age: '3600' }), at);
    noteServerDate(res(new Date(at - 60_000).toUTCString(), { 'x-cache': 'HIT' }), at);
    expect(serverNow() - Date.now()).toBe(5_000);
  });
});
