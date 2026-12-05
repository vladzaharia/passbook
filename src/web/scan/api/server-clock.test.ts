import { afterEach, describe, expect, it } from 'vitest';
import { noteServerDate, resetServerClock, serverNow } from './server-clock.ts';

const res = (date?: string) => ({ headers: new Headers(date ? { date } : {}) });

describe('server clock', () => {
  afterEach(resetServerClock);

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
});
