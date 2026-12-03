import { beforeAll, describe, expect, it } from 'vitest';
import { refusedWhen, setLimit } from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { enqueuePassEmail } from '../delivery/issuance-intent.ts';
import { createPassRow } from '../passes/create.ts';
import { type Kit, setupKit } from '../passes/pass-test-fixtures.ts';
import { clearSettingsCache } from '../settings/service.ts';
import { orgLocalMonth } from './org-month.ts';

let kit: Kit;
let n = 0;
beforeAll(async () => {
  kit = await setupKit();
});

const zoneOf = async (zone: string | null) => {
  await run(kit.env.DB, "DELETE FROM settings WHERE scope = ? AND key = 'org.timeZone'", [
    `org:${kit.org.id}`,
  ]);
  if (zone)
    await run(
      kit.env.DB,
      "INSERT INTO settings (scope, key, value, updated_at) VALUES (?, 'org.timeZone', ?, 1)",
      [`org:${kit.org.id}`, JSON.stringify(zone)],
    );
  clearSettingsCache(kit.env.DB);
};

const usage = (meter: 'emails' | 'passes_issued', localDay: string, quantity: number) =>
  run(
    kit.env.DB,
    `INSERT INTO usage_daily (org_id, meter, local_day, quantity) VALUES (?, ?, ?, ?)
     ON CONFLICT (org_id, meter, local_day) DO UPDATE SET quantity = excluded.quantity`,
    [kit.org.id, meter, localDay, quantity],
  );

const clearUsage = () => run(kit.env.DB, 'DELETE FROM usage_daily WHERE org_id = ?', [kit.org.id]);

const create = () =>
  createPassRow(jobCtxOf(kit), {
    orgId: kit.org.id,
    templateId: kit.template.id,
    templateVersion: kit.template.version,
    input: { memberName: 'Fresh org' },
    source: 'manual',
    mode: 'live',
    actor: { type: 'system', id: null },
    execution: { kind: 'system' },
  });

// 2026-12-31 20:00 in Los Angeles and 2027-01-01 17:00 in Auckland: December and January locally, January in UTC.
const NEW_YEAR_UTC = Date.UTC(2027, 0, 1, 4, 0, 0);
// 2026-11-30 12:00 UTC is Dec 1 01:00 in Auckland, and still November in Los Angeles and UTC.
const AUCKLAND_AHEAD = Date.UTC(2026, 10, 30, 12, 0, 0);

describe('the month of an org with no usage period yet', () => {
  it('is the org-zone month, never UTC', async () => {
    await zoneOf('America/Los_Angeles');
    expect(await orgLocalMonth(kit.ctx, kit.org.id, NEW_YEAR_UTC)).toBe('2026-12');
    await zoneOf('Pacific/Auckland');
    expect(await orgLocalMonth(kit.ctx, kit.org.id, AUCKLAND_AHEAD)).toBe('2026-12');
    await zoneOf(null);
    expect(await orgLocalMonth(kit.ctx, kit.org.id, NEW_YEAR_UTC)).toBe('2026-12');
  });
});

describe('monthly caps before the first usage sync', () => {
  it.each([
    ['America/Los_Angeles', NEW_YEAR_UTC, '2026-12-31', '2027-01-01'],
    ['Pacific/Auckland', AUCKLAND_AHEAD, '2026-12-01', '2026-11-30'],
  ])('count passes of the %s month', async (zone, now, localDay, otherDay) => {
    await zoneOf(zone);
    kit.clock.set(now);
    await setLimit(kit.env.DB, kit.org.id, 'passes.issuedPerMonth', 5);
    await run(kit.env.DB, 'DELETE FROM usage_periods WHERE org_id = ?', [kit.org.id]);
    await clearUsage();
    await usage('passes_issued', localDay, 5);
    expect((await refusedWhen(create))?.code).toBe('FEATURE_LIMIT_REACHED');
    await clearUsage();
    await usage('passes_issued', otherDay, 1000);
    expect(await refusedWhen(create)).toBeNull();
  });

  it('count emails of the org-zone month', async () => {
    await zoneOf('Pacific/Auckland');
    kit.clock.set(AUCKLAND_AHEAD);
    await run(kit.env.DB, 'DELETE FROM usage_periods WHERE org_id = ?', [kit.org.id]);
    await setLimit(kit.env.DB, kit.org.id, 'email.perMonth', 3);
    await setLimit(kit.env.DB, kit.org.id, 'passes.issuedPerMonth', null);
    const pass = await create();
    await clearUsage();
    await usage('emails', '2026-12-01', 3);
    const send = () =>
      enqueuePassEmail(jobCtxOf(kit), {
        passId: pass.id,
        to: `guest-${++n}@example.com`,
        attach: false,
        expected: pass,
      }).then(
        () => null,
        (e: { code?: string }) => e.code,
      );
    expect(await send()).toBe('EMAIL_RATE_LIMITED');
    await clearUsage();
    await usage('emails', '2026-11-30', 1000);
    expect(await send()).toBeNull();
  });
});
