import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import appSource from '../app.ts?raw';
import {
  API_VERSIONS,
  apiVersionGate,
  atLeast,
  effectiveVersion,
  GATED_VERSIONS,
  NEWEST_VERSION,
  pinnedVersion,
  requestVersion,
  sunsetInstant,
  sunsetPassed,
  unadopted,
} from './api-version.ts';
import { ManualClock } from './clock.ts';
import type { AppBindings } from './context.ts';
import { handleError } from './error-handler.ts';

const clock = new ManualClock(Date.UTC(2026, 5, 1));
const at = (iso: string) => clock.set(Date.parse(iso));
const app = new Hono<AppBindings>();
app.onError((e, c) => handleError(e, c) as Response);
app.use('*', async (c, next) => {
  c.set('clock', clock);
  await next();
});
app.use('/api/v1/*', apiVersionGate);
app.get('/api/v1/', (c) =>
  c.json({ pinned: pinnedVersion(c), served: requestVersion(c), new: atLeast(c, '2026-11-20') }),
);
app.get('/api/v1/own', (c) => {
  c.header('Deprecation', '@1');
  c.header('Sunset', 'own');
  return c.json({});
});
app.get('/health', (c) => c.json({ ok: true }));
const get = (headers: Record<string, string> = {}, path = '/api/v1/') =>
  app.request(path, { headers });
const pin = (v: string) => ({ 'PassBook-Version': v });

const GATED = [
  { date: '2026-11-20', sunset: '2026-12-20' },
  { date: '2026-11-22', sunset: '2026-12-22' },
];

describe('versions.json', () => {
  it('lists the versions with a sunset; aliases are not among them', () => {
    expect(GATED_VERSIONS.map((g) => g.date)).toEqual(['2026-11-20', '2026-11-22']);
    expect(API_VERSIONS).toEqual(['2026-11-20', '2026-11-22']);
    expect(NEWEST_VERSION).toBe('2026-11-22');
  });
});

describe('sunset day', () => {
  it('ends at the end of that date in America/Los_Angeles, not UTC midnight', () => {
    // 2026-12-20 23:59:59 PST is 2026-12-21 07:59:59Z.
    expect(sunsetPassed('2026-12-20', Date.parse('2026-12-21T07:59:59Z'))).toBe(false);
    expect(sunsetPassed('2026-12-20', Date.parse('2026-12-21T08:00:00Z'))).toBe(true);
    expect(sunsetPassed('2026-12-20', Date.parse('2026-12-20T00:00:00Z'))).toBe(false);
  });
  it('follows daylight time', () => {
    // 2026-07-01 23:59:59 PDT is 2026-07-02 06:59:59Z.
    expect(sunsetPassed('2026-07-01', Date.parse('2026-07-02T06:59:59Z'))).toBe(false);
    expect(sunsetPassed('2026-07-01', Date.parse('2026-07-02T07:00:00Z'))).toBe(true);
    expect(new Date(sunsetInstant('2026-12-20')).toISOString()).toBe('2026-12-21T08:00:00.000Z');
    expect(new Date(sunsetInstant('2026-07-01')).toISOString()).toBe('2026-07-02T07:00:00.000Z');
  });
});

describe('effectiveVersion', () => {
  const t = (iso: string) => Date.parse(iso);
  it('is the pin before any sunset', () => {
    expect(effectiveVersion(null, t('2026-12-01T00:00:00Z'), GATED)).toBeNull();
    expect(effectiveVersion('2026-11-20', t('2026-12-01T00:00:00Z'), GATED)).toBe('2026-11-20');
  });
  it('raises to the newest version whose sunset has passed', () => {
    const afterFirst = t('2026-12-21T08:00:00Z');
    expect(effectiveVersion(null, afterFirst, GATED)).toBe('2026-11-20');
    expect(effectiveVersion('2026-11-20', afterFirst, GATED)).toBe('2026-11-20');
    const afterBoth = t('2026-12-23T08:00:00Z');
    expect(effectiveVersion(null, afterBoth, GATED)).toBe('2026-11-22');
    expect(effectiveVersion('2026-11-20', afterBoth, GATED)).toBe('2026-11-22');
  });
  it('keeps a pin newer than the floor, including a non-gate date', () => {
    const afterBoth = t('2026-12-23T08:00:00Z');
    expect(effectiveVersion('2026-11-29', afterBoth, GATED)).toBe('2026-11-29');
    expect(unadopted('2026-11-29', GATED)).toEqual([]);
    expect(unadopted('2026-11-22', GATED)).toEqual([]);
    expect(unadopted('2026-11-20', GATED)).toEqual([GATED[1]]);
    expect(unadopted(null, GATED)).toEqual(GATED);
  });
});

describe('PassBook-Version', () => {
  it('lists the first dated version', () => {
    expect(API_VERSIONS).toContain('2026-11-20');
  });

  it('unpinned before the sunsets: old behaviour, three headers for the earliest sunset', async () => {
    at('2026-06-01T12:00:00Z');
    const res = await get();
    expect(await res.json()).toEqual({ pinned: null, served: null, new: false });
    expect(res.headers.get('deprecation')).toBe(`@${Date.UTC(2026, 10, 20) / 1000}`);
    expect(res.headers.get('sunset')).toBe('Mon, 21 Dec 2026 08:00:00 GMT');
    expect(res.headers.get('link')).toBe(
      '</developers/changelog#version-2026-11-20>; rel="deprecation"',
    );
  });

  it('pinned to the first gate: new behaviour, headers point at the second', async () => {
    at('2026-06-01T12:00:00Z');
    const res = await get(pin('2026-11-20'));
    expect(await res.json()).toEqual({ pinned: '2026-11-20', served: '2026-11-20', new: true });
    expect(res.headers.get('link')).toContain('version-2026-11-22');
    expect(res.headers.get('sunset')).toBe('Wed, 23 Dec 2026 08:00:00 GMT');
  });

  it('an alias behaves exactly as its target, headers and body, and is never named', async () => {
    for (const iso of ['2026-06-01T12:00:00Z', '2026-12-23T08:00:00Z']) {
      at(iso);
      const target = await get(pin('2026-11-22'));
      for (const alias of ['2026-11-28', '2026-11-29']) {
        const res = await get(pin(alias));
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual(await target.clone().json());
        expect([...res.headers]).toEqual([...target.headers]);
        expect(JSON.stringify([...res.headers])).not.toContain(alias);
      }
    }
  });

  it('an unlisted date does not name the aliases in its refusal', async () => {
    const res = await get(pin('2026-01-01'));
    expect(JSON.stringify(await res.json())).not.toContain('2026-11-29');
  });

  it('pinned to the newest version, or to an alias of it: no headers', async () => {
    at('2026-06-01T12:00:00Z');
    for (const v of ['2026-11-22', '2026-11-28', '2026-11-29']) {
      const res = await get(pin(v));
      expect(res.status).toBe(200);
      for (const h of ['deprecation', 'sunset', 'link']) expect(res.headers.get(h)).toBeNull();
    }
  });

  it('unpinned after both sunsets: the newest gated behaviour, no headers', async () => {
    at('2026-12-23T08:00:00Z');
    const res = await get();
    expect(await res.json()).toEqual({ pinned: null, served: '2026-11-22', new: true });
    expect(res.headers.get('deprecation')).toBeNull();
    at('2026-12-22T20:00:00Z');
    const between = await get();
    expect(((await between.json()) as { served: string }).served).toBe('2026-11-20');
    expect(between.headers.get('link')).toContain('version-2026-11-22');
  });

  it('an operation that sets its own Deprecation keeps its headers', async () => {
    at('2026-06-01T12:00:00Z');
    const res = await get({}, '/api/v1/own');
    expect(res.headers.get('sunset')).toBe('own');
    expect(res.headers.get('link')).toBeNull();
  });

  it('refuses a date that is not listed, with no headers', async () => {
    const res = await get(pin('2026-01-01'));
    expect(res.status).toBe(422);
    expect(((await res.json()) as { code: string }).code).toBe('API_VERSION_UNKNOWN');
    expect(res.headers.get('sunset')).toBeNull();
  });

  it('refuses Object.prototype member names like any unlisted date', async () => {
    for (const v of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf']) {
      const res = await get(pin(v));
      expect(res.status).toBe(422);
      expect(((await res.json()) as { code: string }).code).toBe('API_VERSION_UNKNOWN');
    }
  });

  it('reads a blank PassBook-Version as no pin', async () => {
    at('2026-06-01T12:00:00Z');
    const res = await get(pin('   '));
    expect(await res.json()).toEqual({ pinned: null, served: null, new: false });
  });

  it('refuses an unlisted date in middleware, before the handler writes', async () => {
    let ran = false;
    const gated = new Hono<AppBindings>();
    gated.onError((e, c) => handleError(e, c) as Response);
    gated.use('*', apiVersionGate);
    gated.post('/', (c) => {
      ran = true;
      return c.json({});
    });
    const post = (headers: Record<string, string> = {}) =>
      gated.request('/', { method: 'POST', headers });
    expect((await post(pin('2026-01-01'))).status).toBe(422);
    expect(ran).toBe(false);
    expect((await post(pin('2026-11-22'))).status).toBe(200);
    expect(ran).toBe(true);
  });

  it('is mounted on /api/v1 only, ahead of the routes', () => {
    const gate = appSource.indexOf("app.use('/api/v1/*', apiVersionGate)");
    expect(gate).toBeGreaterThan(0);
    expect(gate).toBeLessThan(appSource.indexOf('app.route('));
  });

  it('does not touch a route outside /api/v1', async () => {
    const res = await get(pin('2026-01-01'), '/health');
    expect(res.status).toBe(200);
    expect(res.headers.get('sunset')).toBeNull();
  });
});
