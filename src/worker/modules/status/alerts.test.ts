import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { fakeAuth, makeEnv } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { CRON_HOOKS, MINUTE_CRON } from '../../jobs/cron.ts';
import { ManualClock } from '../../platform/clock.ts';
import { all } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { type AlertsHealth, checkAlerts, hourlyAlertSync } from './alerts.ts';

const NOW = Date.UTC(2026, 11, 3, 12, 23);
const DAY = 86_400_000;
const fake = fakeAuth();
const app = createApp({ stores: fake.stores });
let base: AppEnv;
beforeAll(async () => {
  base = await makeEnv();
});

const healthy = (over: Partial<AlertsHealth> = {}): AlertsHealth => ({
  recipients: 2,
  recipientsSyncedAt: NOW - 1000,
  hasAlertTo: false,
  hasWebhook: false,
  lastErrorCode: null,
  lastErrorAt: null,
  lastSentAt: null,
  producers: ['wallet', 'polaris-binding', 'apple-provisioner'].map((worker) => ({
    worker,
    lastDay: NOW - 1000,
  })),
  ...over,
});

function fakeAlerts(h: AlertsHealth | Error = healthy()) {
  const calls: string[][] = [];
  return {
    calls,
    binding: {
      setRecipients: async (emails: string[]) => {
        calls.push(emails);
      },
      health: async () => {
        if (h instanceof Error) throw h;
        return h;
      },
    },
  };
}
const ctxWith = (extra: object, at = NOW) =>
  createServiceContext({ ...base, ...extra } as AppEnv, { clock: new ManualClock(at) });

describe('alerts status check', () => {
  it('fails without a binding or when the Worker does not answer', async () => {
    expect((await checkAlerts(ctxWith({}))).state).toBe('failing');
    expect((await checkAlerts(ctxWith({ ALERTS: fakeAlerts(new Error('x')).binding }))).state).toBe(
      'failing',
    );
  });

  it('is verified when healthy', async () => {
    expect((await checkAlerts(ctxWith({ ALERTS: fakeAlerts().binding }))).state).toBe('verified');
  });

  it('fails on a recent delivery error and on no recipients', async () => {
    const err = healthy({ lastErrorCode: 'ALERTS_MAIL_FAILED', lastErrorAt: NOW - 1000 });
    const hit = await checkAlerts(ctxWith({ ALERTS: fakeAlerts(err).binding }));
    expect(hit.state).toBe('failing');
    expect(hit.detail).toContain('ALERTS_MAIL_FAILED');
    const old = healthy({ lastErrorCode: 'ALERTS_MAIL_FAILED', lastErrorAt: NOW - 2 * DAY });
    expect((await checkAlerts(ctxWith({ ALERTS: fakeAlerts(old).binding }))).state).toBe(
      'verified',
    );
    const none = healthy({ recipients: 0 });
    expect((await checkAlerts(ctxWith({ ALERTS: fakeAlerts(none).binding }))).state).toBe(
      'failing',
    );
  });

  it('is amber for stale recipients or a silent producer', async () => {
    const stale = healthy({ recipientsSyncedAt: NOW - 3 * DAY });
    expect((await checkAlerts(ctxWith({ ALERTS: fakeAlerts(stale).binding }))).state).toBe(
      'degraded',
    );
    const quiet = healthy({ producers: [{ worker: 'wallet', lastDay: NOW - 3 * DAY }] });
    const out = await checkAlerts(ctxWith({ ALERTS: fakeAlerts(quiet).binding }));
    expect(out.state).toBe('degraded');
    expect(out.detail).toContain('polaris-binding');
  });
});

describe('recipient sync hook', () => {
  it('is registered on the minute cron and syncs only at minute 23', async () => {
    expect(CRON_HOOKS[MINUTE_CRON]?.map((h) => h.name)).toContain('alerts.recipients');
    const fa = fakeAlerts();
    await hourlyAlertSync(ctxWith({ ALERTS: fa.binding }, NOW + 60_000));
    expect(fa.calls).toHaveLength(0);
    await hourlyAlertSync(ctxWith({ ALERTS: fa.binding }, NOW));
    expect(fa.calls).toHaveLength(1);
  });

  it('catches up on a later minute when the list is over an hour old', async () => {
    const stale = fakeAlerts(healthy({ recipientsSyncedAt: NOW - 2 * 3_600_000 }));
    await hourlyAlertSync(ctxWith({ ALERTS: stale.binding }, NOW + 60_000));
    expect(stale.calls).toHaveLength(1);
    const never = fakeAlerts(healthy({ recipientsSyncedAt: null }));
    await hourlyAlertSync(ctxWith({ ALERTS: never.binding }, NOW + 60_000));
    expect(never.calls).toHaveLength(1);
  });
});

describe('POST /api/v1/platform/alerts/test', () => {
  const send = (headers: Record<string, string>, extra: object = {}) =>
    app.request(
      '/api/v1/platform/alerts/test',
      { method: 'POST', headers: { ...headers, 'content-type': 'application/json' } },
      { ...base, ...extra } as AppEnv,
    );
  const audited = async () =>
    all<{ id: number }>(env.DB, "SELECT id FROM audit_log WHERE action = 'alerts.test'");

  it('is for platform admins only', async () => {
    const fa = fakeAlerts();
    await expectProblem(await send(fake.user(), { ALERTS: fa.binding }), 403, 'FORBIDDEN');
    expect(fa.calls).toHaveLength(0);
  });

  it('needs a recent sign-in', async () => {
    const fa = fakeAlerts();
    const stale = fake.session({ roles: ['admin'], authTime: 0 });
    await expectProblem(await send(stale, { ALERTS: fa.binding }), 403, 'STEP_UP_REQUIRED');
    expect(fa.calls).toHaveLength(0);
  });

  it('syncs the recipients, audits and answers ok', async () => {
    const before = (await audited()).length;
    const fa = fakeAlerts();
    const res = await send(fake.admin(), { ALERTS: fa.binding });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(fa.calls).toHaveLength(1);
    expect((await audited()).length).toBe(before + 1);
  });

  it('is unavailable without the binding', async () => {
    await expectProblem(await send(fake.admin()), 503, 'ALERTS_UNAVAILABLE');
  });
});
