import { beforeAll, describe, expect, it } from 'vitest';
import { setLimit } from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { createPassRow } from '../passes/create.ts';
import { type Kit, setupKit } from '../passes/pass-test-fixtures.ts';
import { clearSettingsCache } from '../settings/service.ts';
import { syncOrgUsage } from '../usage/usage-daily.ts';
import { jobCtxOf } from './delivery-test-fixtures.ts';
import { emailCaps } from './email-limits.ts';
import { enqueuePassEmail } from './issuance-intent.ts';

let kit: Kit;
let n = 0;
beforeAll(async () => {
  kit = await setupKit();
});

const pass = () =>
  createPassRow(jobCtxOf(kit), {
    orgId: kit.org.id,
    templateId: kit.template.id,
    templateVersion: kit.template.version,
    input: { memberName: 'Monthly mail' },
    source: 'manual',
    mode: 'live',
    actor: { type: 'system', id: null },
    execution: { kind: 'system' },
  });

const send = async (p: Awaited<ReturnType<typeof pass>>) =>
  enqueuePassEmail(jobCtxOf(kit), {
    passId: p.id,
    to: `guest-${++n}@example.com`,
    attach: false,
    expected: p,
  }).then(
    () => null,
    (e: { code?: string; status?: number }) => ({ code: e.code, status: e.status }),
  );

const sentOn = (localDay: string, quantity: number) =>
  run(
    kit.env.DB,
    `INSERT INTO usage_daily (org_id, meter, local_day, quantity) VALUES (?, 'emails', ?, ?)
     ON CONFLICT (org_id, meter, local_day) DO UPDATE SET quantity = excluded.quantity`,
    [kit.org.id, localDay, quantity],
  );

describe('emails per month', () => {
  it('refuses past the cap and allows the next month in the org zone', async () => {
    await run(
      kit.env.DB,
      `INSERT INTO settings (scope, key, value, updated_at) VALUES (?, 'org.timeZone', ?, 1)
       ON CONFLICT (scope, key) DO UPDATE SET value = excluded.value`,
      [`org:${kit.org.id}`, JSON.stringify('America/Los_Angeles')],
    );
    clearSettingsCache(kit.env.DB);
    const p = await pass();
    await setLimit(kit.env.DB, kit.org.id, 'email.perMonth', 100);
    // 21:00 on Nov 30 in Los Angeles is already December in UTC.
    kit.clock.set(Date.UTC(2026, 11, 1, 5, 0, 0));
    await syncOrgUsage(kit.ctx, kit.org.id);
    await sentOn('2026-11-30', 99);
    expect(await send(p)).toBeNull();
    await sentOn('2026-11-30', 100);
    expect(await send(p)).toEqual({ code: 'EMAIL_RATE_LIMITED', status: 429 });
    // 01:00 on Dec 1 in Los Angeles: a new month, nothing used.
    kit.clock.set(Date.UTC(2026, 11, 1, 9, 0, 0));
    await syncOrgUsage(kit.ctx, kit.org.id);
    expect(await send(p)).toBeNull();
  });

  it('has no monthly cap on a plan that carries none', async () => {
    await setLimit(kit.env.DB, kit.org.id, 'email.perMonth', null);
    await sentOn('2026-12-01', 100_000);
    expect(await send(await pass())).toBeNull();
  });
});

describe('emails queued but not yet sent', () => {
  it('count toward the monthly cap and are refused as the monthly limit', async () => {
    await run(kit.env.DB, "UPDATE outbox SET state = 'cancelled' WHERE org_id = ?", [kit.org.id]);
    await sentOn('2026-12-01', 1);
    await setLimit(kit.env.DB, kit.org.id, 'email.perMonth', 3);
    kit.clock.set(Date.UTC(2026, 11, 2, 12, 0, 0));
    await syncOrgUsage(kit.ctx, kit.org.id);
    const p = await pass();
    expect(await send(p)).toBeNull();
    expect(await send(p)).toBeNull();
    const refused = await enqueuePassEmail(jobCtxOf(kit), {
      passId: p.id,
      to: 'late@example.com',
      attach: false,
      expected: p,
    }).catch((e: { issues?: { message: string }[]; headers?: Record<string, string> }) => e);
    expect(refused).toMatchObject({ code: 'EMAIL_RATE_LIMITED', issues: [{ message: 'month' }] });
  });
});

describe('emails per day on Backstage', () => {
  it('the cap reaches 10,000 on the settings defaults', async () => {
    await setLimit(kit.env.DB, kit.org.id, 'email.perDay', 10_000);
    clearSettingsCache(kit.env.DB);
    expect((await emailCaps(kit.ctx, kit.org.id)).orgCap).toBe(10_000);
  });
});
