import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { fakeRateLimiter } from '../../../../test/helpers/index.ts';
import { scanningSessionsFixture } from './scanning-sessions-test-fixtures.ts';

const fixture = scanningSessionsFixture();
beforeAll(fixture.setup);

const report = (over: Record<string, unknown> = {}) => ({
  id: 'crash-0001',
  kind: 'crash',
  at: 1_700_000_000_000,
  appVersion: '1.4.2',
  os: 'iOS 18.2',
  detail: 'EXC_BAD_ACCESS SIGSEGV 0xdeadbeef',
  ...over,
});
const PATH = '/scan/device/diagnostics';

async function pairedHeaders(name: string, surface = 'phone') {
  const { parent, device, pair } = fixture;
  const made = await device((await parent(name)).id, `${name} device`, surface);
  return pair(made.pairing?.code ?? '');
}

afterEach(() => vi.restoreAllMocks());

describe('POST /scan/device/diagnostics', () => {
  it('accepts a report, logs codes only and writes an analytics point', async () => {
    const { kit, call } = fixture;
    const points: unknown[] = [];
    Object.assign(kit.env, { EVENTS: { writeDataPoint: (p: unknown) => points.push(p) } });
    const headers = await pairedHeaders('Diag accepted');
    const lines: string[] = [];
    for (const method of ['log', 'info', 'warn', 'error'] as const)
      vi.spyOn(console, method).mockImplementation((...a: unknown[]) => {
        lines.push(a.map(String).join(' '));
      });
    const response = await call('POST', PATH, { reports: [report()] }, headers);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ids: ['crash-0001'] });
    const logged = lines.filter((l) => l.includes('scan.app_crash'));
    expect(logged).toHaveLength(1);
    expect(logged[0]).toContain('SCAN_APP_CRASH');
    expect(logged[0]).toContain('"osMajor":"18"');
    for (const secret of ['EXC_BAD_ACCESS', 'deadbeef', 'crash-0001', headers['x-csrf-token']])
      expect(lines.join('\n')).not.toContain(secret);
    expect(points).toHaveLength(1);
    expect(JSON.stringify(points[0])).toContain('scan.app_crash');
  });

  it('accepts a customer screen', async () => {
    const headers = await pairedHeaders('Diag screen', 'customer');
    const response = await fixture.call('POST', PATH, { reports: [report()] }, headers);
    expect(response.status).toBe(200);
  });

  it('refuses a body over the cap', async () => {
    const headers = await pairedHeaders('Diag big');
    const body = { reports: [report({ detail: 'a'.repeat(20_000) })] };
    const response = await fixture.call('POST', PATH, body, headers);
    expect(response.status).toBe(413);
  });

  it('refuses a free-text field that is not a code', async () => {
    const headers = await pairedHeaders('Diag text');
    const response = await fixture.call(
      'POST',
      PATH,
      { reports: [report({ detail: 'https://example.com/?token=abc' })] },
      headers,
    );
    expect(response.status).toBe(422);
  });

  it('refuses a call with no device credential', async () => {
    const response = await fixture.call('POST', PATH, { reports: [report()] }, {});
    expect([401, 403]).toContain(response.status);
  });

  it('rate limits per device', async () => {
    const { kit, call } = fixture;
    const original = kit.env.RL_SCAN;
    const headers = await pairedHeaders('Diag limit');
    Object.assign(kit.env, { RL_SCAN: fakeRateLimiter({ limit: 1 }) });
    try {
      expect((await call('POST', PATH, { reports: [report()] }, headers)).status).toBe(200);
      expect((await call('POST', PATH, { reports: [report()] }, headers)).status).toBe(429);
    } finally {
      Object.assign(kit.env, { RL_SCAN: original });
    }
  });
});
