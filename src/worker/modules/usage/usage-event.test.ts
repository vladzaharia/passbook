import { beforeAll, describe, expect, it } from 'vitest';
import { eventAttendeesMeter, eventEmailsMeter } from '../../../shared/contracts/usage-event.ts';
import { all, first, run } from '../../platform/db.ts';
import { readEventPass } from '../billing/service-event-pass.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';
import { closeDays } from './gauge.ts';
import { eventAttendees } from './repo-event.ts';
import { syncOrgUsage } from './usage-daily.ts';

const HOUR = 3_600_000;
// Festival: doors Sat 16 and Sun 17 November 2030 in Los Angeles; sales open Mon 11 November.
const SALE = Date.UTC(2030, 10, 11, 8);
const ENDS = Date.UTC(2030, 10, 18, 8);

let rk: RetentionKit;
beforeAll(async () => {
  rk = await retentionKit();
});
const kit = () => rk.kit;
const db = () => rk.kit.env.DB;

const meters = (orgId: string) =>
  all<{ meter: string; local_day: string; quantity: number }>(
    db(),
    'SELECT meter, local_day, quantity FROM usage_daily WHERE org_id = ? ORDER BY meter, local_day',
    [orgId],
  );

async function festival(status = 'active') {
  const o = await rk.org();
  kit().clock.set(Date.UTC(2030, 10, 9, 20));
  await syncOrgUsage(kit().ctx, o.orgId);
  const seed = await kit().pass({ orgId: o.orgId });
  const tpl = await first<{ template_id: string }>(
    db(),
    'SELECT template_id FROM passes WHERE id = ?',
    [seed.id],
  );
  const eventId = `ep-${o.orgId}`;
  await run(
    db(),
    `INSERT INTO event_passes (id, org_id, catalog_version, size, status, on_sale_from, ends_at, fee_minor, accepted_total_minor, created_at, idempotency_key)
     VALUES (?, ?, 1, 'S', ?, ?, ?, 19900, 19900, 0, ?)`,
    [eventId, o.orgId, status, SALE, ENDS, `k-${eventId}`],
  );
  await run(
    db(),
    "INSERT INTO event_pass_bindings (event_pass_id, org_id, kind, ref) VALUES (?, ?, 'template', ?)",
    [eventId, o.orgId, tpl?.template_id],
  );
  return { ...o, eventId, templateId: tpl?.template_id ?? '' };
}

describe('event pass metering', () => {
  it('keeps event passes off the plan meters and counts them on the event', async () => {
    const f = await festival();
    // Before sales open: a plan pass.
    kit().clock.set(Date.UTC(2030, 10, 10, 20));
    await syncOrgUsage(kit().ctx, f.orgId);
    await kit().pass({ orgId: f.orgId });
    // In the window: two event attendees on the 12th and one on the 16th.
    kit().clock.set(Date.UTC(2030, 10, 12, 20));
    await syncOrgUsage(kit().ctx, f.orgId);
    await kit().pass({ orgId: f.orgId });
    await kit().pass({ orgId: f.orgId });
    kit().clock.set(Date.UTC(2030, 10, 16, 20));
    await syncOrgUsage(kit().ctx, f.orgId);
    await kit().pass({ orgId: f.orgId });
    // A test pass in the window counts nowhere.
    await kit().pass({ orgId: f.orgId, mode: 'test' });
    // After the event: a plan pass again.
    kit().clock.set(Date.UTC(2030, 10, 20, 20));
    await syncOrgUsage(kit().ctx, f.orgId);
    await kit().pass({ orgId: f.orgId });

    expect(await eventAttendees(db(), f.orgId, f.eventId)).toBe(3);
    const rows = (await meters(f.orgId)).filter((r) => r.local_day >= '2030-11-10');
    expect(rows).toEqual([
      { meter: eventAttendeesMeter(f.eventId), local_day: '2030-11-12', quantity: 2 },
      { meter: eventAttendeesMeter(f.eventId), local_day: '2030-11-16', quantity: 1 },
      { meter: 'passes_issued', local_day: '2030-11-10', quantity: 1 },
      { meter: 'passes_issued', local_day: '2030-11-20', quantity: 1 },
    ]);
  });

  it('leaves event attendees out of the live-passes gauge', async () => {
    const f = await festival();
    kit().clock.set(Date.UTC(2030, 10, 12, 20));
    await syncOrgUsage(kit().ctx, f.orgId);
    const inWindow = await kit().pass({ orgId: f.orgId });
    const plan = await first<{ id: string }>(
      db(),
      'SELECT id FROM passes WHERE org_id = ? AND created_at < ? LIMIT 1',
      [f.orgId, SALE],
    );
    const from = Date.UTC(2030, 10, 12, 18);
    for (const pass of [inWindow.id, plan?.id ?? '']) {
      await run(
        db(),
        `INSERT INTO pass_live_spans (id, org_id, pass_id, platform, live_from, last_used_at)
         VALUES (?, ?, ?, 'web', ?, ?)`,
        [`sp-${pass}`, f.orgId, pass, from, from],
      );
    }
    kit().clock.set(from + 2 * HOUR);
    await syncOrgUsage(kit().ctx, f.orgId);
    await closeDays(kit().ctx, f.orgId);
    const g = await first<{ value: number }>(
      db(),
      "SELECT value FROM usage_gauge_daily WHERE org_id = ? AND meter = 'live_passes' AND local_day = '2030-11-12'",
      [f.orgId],
    );
    expect(g?.value).toBe(1);
  });

  it('ignores an event pass that is still pending', async () => {
    const f = await festival('pending');
    kit().clock.set(Date.UTC(2030, 10, 12, 20));
    await syncOrgUsage(kit().ctx, f.orgId);
    await kit().pass({ orgId: f.orgId });
    expect(await eventAttendees(db(), f.orgId, f.eventId)).toBe(0);
    const rows = (await meters(f.orgId)).filter((r) => r.local_day === '2030-11-12');
    expect(rows).toEqual([{ meter: 'passes_issued', local_day: '2030-11-12', quantity: 1 }]);
  });

  it('keeps a pass issued before the event pass existed in the gauge', async () => {
    const o = await rk.org();
    kit().clock.set(Date.UTC(2030, 10, 12, 20));
    await syncOrgUsage(kit().ctx, o.orgId);
    const early = await kit().pass({ orgId: o.orgId });
    const tpl = await first<{ template_id: string }>(
      db(),
      'SELECT template_id FROM passes WHERE id = ?',
      [early.id],
    );
    const eventId = `ep-late-${o.orgId}`;
    await run(
      db(),
      `INSERT INTO event_passes (id, org_id, catalog_version, size, status, on_sale_from, ends_at, fee_minor, accepted_total_minor, created_at, idempotency_key)
       VALUES (?, ?, 1, 'S', 'active', ?, ?, 19900, 19900, 0, ?)`,
      [eventId, o.orgId, SALE, ENDS, `k-${eventId}`],
    );
    await run(
      db(),
      "INSERT INTO event_pass_bindings (event_pass_id, org_id, kind, ref) VALUES (?, ?, 'template', ?)",
      [eventId, o.orgId, tpl?.template_id],
    );
    const from = Date.UTC(2030, 10, 12, 18);
    await run(
      db(),
      `INSERT INTO pass_live_spans (id, org_id, pass_id, platform, live_from, last_used_at)
       VALUES (?, ?, ?, 'web', ?, ?)`,
      [`sp-${early.id}`, o.orgId, early.id, from, from],
    );
    kit().clock.set(from + 2 * HOUR);
    await syncOrgUsage(kit().ctx, o.orgId);
    await closeDays(kit().ctx, o.orgId);
    const g = await first<{ value: number }>(
      db(),
      "SELECT value FROM usage_gauge_daily WHERE org_id = ? AND meter = 'live_passes' AND local_day = '2030-11-12'",
      [o.orgId],
    );
    expect(g?.value).toBe(1);
  });

  it('counts emails for event passes on the event, and leaves the plan meter alone', async () => {
    const f = await festival();
    kit().clock.set(Date.UTC(2030, 10, 10, 20));
    await syncOrgUsage(kit().ctx, f.orgId);
    const plain = await kit().pass({ orgId: f.orgId });
    kit().clock.set(Date.UTC(2030, 10, 12, 20));
    await syncOrgUsage(kit().ctx, f.orgId);
    const attendee = await kit().pass({ orgId: f.orgId });
    const send = async (passId: string) => {
      const id = kit().fx.ids.id();
      await run(
        db(),
        "INSERT INTO outbox (id, org_id, kind, pass_id, state, created_at) VALUES (?, ?, 'email', ?, 'pending', ?)",
        [id, f.orgId, passId, kit().clock.now()],
      );
      await run(db(), "UPDATE outbox SET state = 'sent', finished_at = ? WHERE id = ?", [
        kit().clock.now(),
        id,
      ]);
    };
    await send(attendee.id);
    await send(attendee.id);
    await send(plain.id);

    const rows = await meters(f.orgId);
    expect(rows.filter((r) => r.meter === 'emails')).toEqual([
      { meter: 'emails', local_day: '2030-11-12', quantity: 1 },
    ]);
    expect(rows.filter((r) => r.meter === eventEmailsMeter(f.eventId))).toEqual([
      { meter: eventEmailsMeter(f.eventId), local_day: '2030-11-12', quantity: 2 },
    ]);
    const dto = await readEventPass(kit().ctx, f.orgId, f.eventId);
    expect(dto).toMatchObject({ attendees: 1, emails: 2 });
  });
});
