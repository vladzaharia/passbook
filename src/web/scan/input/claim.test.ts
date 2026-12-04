import { describe, expect, it, vi } from 'vitest';
import { BADGE_QUIET_MS, badgeReadOf, createInputClaims } from './claim.ts';
import type { RawRead } from './types.ts';

const origins = ['https://scan.test'];
function fake() {
  const timers: { fn: () => void; ms: number; live: boolean }[] = [];
  return {
    timers,
    setTimeout: (fn: () => void, ms: number) => timers.push({ fn, ms, live: true }) - 1,
    clearTimeout: (h: unknown) => {
      const t = timers[h as number];
      if (t) t.live = false;
    },
  };
}
let n = 0;
const ids = { id: () => `salt-${++n}` };
const sources: RawRead[] = [
  { method: 'camera', code: 'PBR1G-abc', format: 'qr' },
  { method: 'wedge', code: 'PBR1G-abc' },
  { method: 'nfc', code: 'PBR1G-abc' },
  { method: 'nfc', tag: { uid: '04a2b3c4d5e6f7', tech: 'unknown', source: 'webnfc' } },
];

describe('input claims', () => {
  it.each(sources)('routes a $method read to the sheet while it holds the input', (raw) => {
    const claims = createInputClaims({ origins, clock: fake(), ids });
    const consumer = { read: vi.fn(), refused: vi.fn() };
    const release = claims.acquire('badge', consumer);
    expect(release).not.toBeNull();
    expect(claims.route(raw)).toBe(true);
    expect(consumer.read).toHaveBeenCalledTimes(1);
    expect(consumer.refused).not.toHaveBeenCalled();
  });

  it('leaves every read to the door when no sheet holds the input', () => {
    const claims = createInputClaims({ origins, clock: fake(), ids });
    for (const raw of sources) expect(claims.route(raw)).toBe(false);
    expect(claims.held()).toBe(false);
  });

  it('is exclusive: a second acquire fails until the first releases', () => {
    const claims = createInputClaims({ origins, clock: fake(), ids });
    const a = { read: vi.fn() };
    const b = { read: vi.fn() };
    const release = claims.acquire('badge', a);
    expect(claims.acquire('badge', b)).toBeNull();
    release?.();
    expect(claims.acquire('badge', b)).not.toBeNull();
  });

  it('sends a read after release to the door, and a stale release frees nothing', () => {
    const claims = createInputClaims({ origins, clock: fake(), ids });
    const a = { read: vi.fn() };
    const release = claims.acquire('badge', a);
    release?.();
    expect(claims.route(sources[0] as RawRead)).toBe(false);
    expect(a.read).not.toHaveBeenCalled();
    const b = { read: vi.fn() };
    claims.acquire('badge', b);
    release?.();
    expect(claims.held()).toBe(true);
  });

  it('keeps non-badge reads from the door and from the consumer', () => {
    const claims = createInputClaims({ origins, clock: fake(), ids });
    const consumer = { read: vi.fn(), refused: vi.fn() };
    claims.acquire('badge', consumer);
    const lookup: RawRead = { method: 'manual', passId: 'p1' };
    const portal: RawRead = { method: 'camera', code: 'PBR1W-handle-123456' };
    const ownLink: RawRead = { method: 'camera', code: 'https://scan.test/p/abc' };
    for (const raw of [lookup, portal, ownLink]) expect(claims.route(raw)).toBe(true);
    expect(consumer.read).not.toHaveBeenCalled();
    expect(consumer.refused).toHaveBeenCalledTimes(3);
  });

  it('builds only the contract read: a code or a tag, no kind or level', () => {
    expect(badgeReadOf({ method: 'camera', code: ' PBR1G-abc\n', format: 'qr' }, origins)).toEqual({
      code: 'PBR1G-abc',
      method: 'camera',
    });
    const tag = badgeReadOf(sources[3] as RawRead, origins);
    expect(Object.keys(tag ?? {}).sort()).toEqual(['method', 'tag']);
  });
});

describe('input claims: refusals', () => {
  const refused = (raw: RawRead) => {
    const claims = createInputClaims({ origins, clock: fake(), ids });
    const consumer = { read: vi.fn(), refused: vi.fn() };
    claims.acquire('badge', consumer);
    expect(claims.route(raw)).toBe(true);
    return consumer;
  };
  it.each([
    [
      'an own /p/ link in an NDEF value',
      {
        method: 'nfc',
        tag: {
          ndef: { type: 'url', value: 'https://scan.test/p/abc' },
          tech: 'unknown',
          source: 'webnfc',
        },
      },
    ],
    ['a /b/ link on the public origin', { method: 'camera', code: 'https://wallet.example/b/xyz' }],
    ['a lowercase portal code', { method: 'wedge', code: 'pbr1w-handle-123456' }],
    ['an AIM-prefixed portal code', { method: 'camera', code: ']Q1PBR1W-handle-123456' }],
  ] as [string, RawRead][])('refuses %s', (_name, raw) => {
    const c = refused(raw);
    expect(c.read).not.toHaveBeenCalled();
    expect(c.refused).toHaveBeenCalledTimes(1);
  });
});

describe('input claims: reset and quiet window', () => {
  it('reset tells the consumer, frees the input and sends the next read to the door', () => {
    const claims = createInputClaims({ origins, clock: fake(), ids });
    const consumer = { read: vi.fn(), reset: vi.fn() };
    claims.acquire('badge', consumer);
    claims.reset();
    expect(consumer.reset).toHaveBeenCalledTimes(1);
    expect(claims.held()).toBe(false);
    expect(claims.route(sources[0] as RawRead)).toBe(false);
  });

  it('swallows the same badge read after release until the window ends, then wipes it', () => {
    const clock = fake();
    const claims = createInputClaims({ origins, clock, ids });
    const release = claims.acquire('badge', { read: vi.fn() });
    claims.route(sources[1] as RawRead);
    release?.();
    expect(clock.timers.filter((t) => t.live).map((t) => t.ms)).toEqual([BADGE_QUIET_MS]);
    expect(claims.route(sources[1] as RawRead)).toBe(true);
    expect(claims.route({ method: 'wedge', code: 'PBR1G-other' })).toBe(false);
    clock.timers.find((t) => t.live)?.fn();
    expect(claims.route(sources[1] as RawRead)).toBe(false);
  });

  it('a held badge that keeps re-reading restarts the window; another read does not', () => {
    const clock = fake();
    const claims = createInputClaims({ origins, clock, ids });
    const release = claims.acquire('badge', { read: vi.fn() });
    claims.route(sources[1] as RawRead);
    release?.();
    const first = clock.timers.findIndex((t) => t.live);
    expect(claims.route({ method: 'wedge', code: 'PBR1G-other' })).toBe(false);
    expect(clock.timers.filter((t) => t.live)).toHaveLength(1);
    expect(claims.route(sources[1] as RawRead)).toBe(true);
    expect(clock.timers[first]?.live).toBe(false);
    clock.timers[first]?.fn();
    expect(claims.route(sources[1] as RawRead)).toBe(true);
    clock.timers.find((t) => t.live)?.fn();
    expect(claims.route(sources[1] as RawRead)).toBe(false);
  });

  it('a release without a read, or a reset, leaves no window', () => {
    const clock = fake();
    const claims = createInputClaims({ origins, clock, ids });
    claims.acquire('badge', { read: vi.fn() })?.();
    expect(clock.timers).toHaveLength(0);
    const release = claims.acquire('badge', { read: vi.fn() });
    claims.route(sources[1] as RawRead);
    release?.();
    claims.dispose();
    expect(clock.timers.filter((t) => t.live)).toHaveLength(0);
    expect(claims.route(sources[1] as RawRead)).toBe(false);
  });

  it('a reset after release keeps the quiet window', () => {
    const claims = createInputClaims({ origins, clock: fake(), ids });
    const release = claims.acquire('badge', { read: vi.fn() });
    claims.route(sources[1] as RawRead);
    release?.();
    claims.reset();
    expect(claims.route(sources[1] as RawRead)).toBe(true);
  });

  it('a sheet reopened while the old one resets keeps its new claim', () => {
    const claims = createInputClaims({ origins, clock: fake(), ids });
    const next = { read: vi.fn() };
    let release2: (() => void) | null = null;
    const old = {
      read: vi.fn(),
      reset: () => {
        release2 = claims.acquire('badge', next);
      },
    };
    claims.acquire('badge', old);
    claims.reset();
    expect(release2).not.toBeNull();
    expect(claims.held()).toBe(true);
    claims.route(sources[1] as RawRead);
    expect(next.read).toHaveBeenCalledTimes(1);
  });

  it('salts the repeat fingerprint per acquire', () => {
    const seen: string[] = [];
    const claims = createInputClaims({
      origins,
      clock: fake(),
      ids: {
        id: () => {
          const v = `s${seen.length}`;
          seen.push(v);
          return v;
        },
      },
    });
    claims.acquire('badge', { read: vi.fn() })?.();
    claims.acquire('badge', { read: vi.fn() })?.();
    expect(seen).toEqual(['s0', 's1']);
  });
});
