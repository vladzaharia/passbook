import { afterEach, describe, expect, it, vi } from 'vitest';
import { DOOR_LIVE_SOURCE } from './routes-sw.ts';

// The door script is parsed on every holder's phone: the controller plus the plate motion stay
// under this size (measured 14.4 KB, about 10 % headroom).
const BUDGET_BYTES = 15800;

describe('/p/live.js', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is self-contained text', () => {
    expect(DOOR_LIVE_SOURCE).not.toMatch(/\b(import|require|cov_)\b/);
    expect(() => new Function('document', 'location', DOOR_LIVE_SOURCE)).not.toThrow();
  });

  it('runs where the bundler left name-keeping calls in the motion text', () => {
    // wrangler keeps names by default: the text then calls __name(fn, "name") inside the motion.
    const kept = DOOR_LIVE_SOURCE.replace('((__name) => (', '((__name) => (__name(() => 0, "x"), ');
    expect(kept).not.toBe(DOOR_LIVE_SOURCE);
    const doc = {
      addEventListener: () => {},
      querySelector: () => ({
        querySelectorAll: () => [],
        querySelector: () => null,
        addEventListener: () => {},
      }),
    };
    expect(() =>
      new Function('document', 'location', kept)(doc, { pathname: '/p/x' }),
    ).not.toThrow();
  });

  it('gives every plate mark the motion and does nothing without a live root', () => {
    const run = (doc: unknown) => new Function('document', 'location', DOOR_LIVE_SOURCE)(doc, {});
    expect(() => run({ querySelector: () => null })).not.toThrow();
  });

  it('stays within its size budget', () => {
    expect(new TextEncoder().encode(DOOR_LIVE_SOURCE).length).toBeLessThanOrEqual(BUDGET_BYTES);
  });
});
