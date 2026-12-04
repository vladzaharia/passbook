import { beforeAll, describe, expect, it, vi } from 'vitest';
import { act, kit, setupActionFixture, tpl } from './act-test-fixtures.ts';
import { codeOf, key } from './test-kit.ts';

beforeAll(setupActionFixture);

// `cache` closes the header when the guard cache served the request (G2): `hit` or `miss`.
const SERVER_TIMING =
  /^guard;dur=\d+, act;dur=\d+, total;dur=\d+, db;desc="trips (\d+)"(?:, cache;desc="(?:hit|miss)")?$/;

const tripsOf = (res: Response): number => {
  const match = SERVER_TIMING.exec(res.headers.get('server-timing') ?? '');
  expect(match, res.headers.get('server-timing') ?? 'no header').not.toBeNull();
  return Number(match?.[1]);
};

// Whole request, guard included. Measured 2026-11-30: 8 for a warm check-in, 9 for a lookup.
// Raise a ceiling only with the harness numbers (speed-trace) in the commit.
const ACTION_TRIPS = 8;
const LOOKUP_TRIPS = 9;

describe('scan request timing', () => {
  it('a warm check-in sends Server-Timing and stays within its trip budget', async () => {
    const scanner = await kit.scanner({ templateIds: [tpl] });
    await act(scanner.headers, codeOf(await kit.scanPass(tpl)));
    const pass = await kit.scanPass(tpl);
    const res = await act(scanner.headers, codeOf(pass));
    expect(res.status).toBe(200);
    expect(tripsOf(res)).toBeLessThanOrEqual(ACTION_TRIPS);
    expect(res.headers.get('server-timing')).toMatch(/, cache;desc="hit"$/);
    expect(res.headers.get('server-timing')).not.toContain(pass.id);
  });

  it('a lookup sends Server-Timing and stays within its trip budget', async () => {
    const scanner = await kit.scanner({ templateIds: [tpl] });
    const pass = await kit.scanPass(tpl);
    const res = await kit.post(scanner.headers, '/lookup', { q: pass.scanCode ?? '' });
    expect(res.status).toBe(200);
    expect(tripsOf(res)).toBeLessThanOrEqual(LOOKUP_TRIPS);
  });

  it('an unauthenticated request gets no timing header', async () => {
    const res = await kit.post({}, '/lookup', { q: 'x' });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.headers.get('server-timing')).toBeNull();
  });

  it('other scan routes carry no timing header', async () => {
    const scanner = await kit.scanner({ templateIds: [tpl] });
    const res = await kit.get(scanner.headers, '/scans');
    expect(res.headers.get('server-timing')).toBeNull();
  });

  it('logs scan.timing with the org and numbers only', async () => {
    const scanner = await kit.scanner({ templateIds: [tpl] });
    const lines: string[] = [];
    const spies = (['log', 'info', 'warn', 'error'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation((line: unknown) => {
        lines.push(String(line));
      }),
    );
    try {
      const pass = await kit.scanPass(tpl);
      await act(scanner.headers, codeOf(pass));
      const line = lines.find((l) => l.includes('scan.timing'));
      expect(line).toBeDefined();
      expect(line).toContain(kit.org.id);
      expect(line).not.toContain(pass.id);
      expect(line).not.toContain(codeOf(pass).code ?? '@@');
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });
});

describe('scan rate limits run together', () => {
  const limiter = (log: string[], name: string, success: boolean) => ({
    limit: async () => {
      log.push(`start:${name}`);
      await Promise.resolve();
      log.push(`end:${name}`);
      return { success };
    },
  });

  async function post(org: boolean, actor: boolean) {
    const scanner = await kit.scanner({ templateIds: [tpl] });
    const log: string[] = [];
    const saved = { org: kit.env.RL_SCAN_ORG, scan: kit.env.RL_SCAN };
    Object.assign(kit.env, {
      RL_SCAN_ORG: limiter(log, 'org', org),
      RL_SCAN: limiter(log, 'scan', actor),
    });
    try {
      const res = await kit.post(scanner.headers, '/actions', {
        idempotencyKey: key(),
        input: codeOf(await kit.scanPass(tpl)),
        clientTs: kit.clock.now(),
        actionId: 'auto',
      });
      return { res, log };
    } finally {
      Object.assign(kit.env, { RL_SCAN_ORG: saved.org, RL_SCAN: saved.scan });
    }
  }

  it('calls both bindings before either answers', async () => {
    const { res, log } = await post(true, true);
    expect(res.status).toBe(200);
    expect(log.slice(0, 2)).toEqual(['start:org', 'start:scan']);
  });

  it('refuses with 429 when the org budget is spent', async () => {
    expect((await post(false, true)).res.status).toBe(429);
  });

  it('refuses with 429 when the scanner budget is spent', async () => {
    expect((await post(true, false)).res.status).toBe(429);
  });
});
