import { beforeAll, describe, expect, it } from 'vitest';
import { ScanReasonSchema } from '../../../shared/contracts/scan-reasons.ts';
import { CUSTOMER_REASON_SUB } from '../../../shared/copy/scan-customer.ts';
import { liveRecipient } from './live-auth.ts';
import { liveRowFor, liveRowsFor } from './live-render.ts';
import { type SessionLiveFixtures, sessionLiveFixtures } from './session-live-test-fixtures.ts';

let fixtures: SessionLiveFixtures;
beforeAll(async () => {
  fixtures = await sessionLiveFixtures();
});

const NAME = 'Private name';
const REASONS = ScanReasonSchema.options.filter((r) => r !== 'choose');
const SUBS = Object.values(CUSTOMER_REASON_SUB).filter((s): s is string => s !== null);

async function screen(name: string, role: 'customer' | 'desk', settings?: object) {
  const { kit, parent, child, pairedAttachment, withSourceProof, row } = fixtures;
  const session = await parent(name);
  const attachment = await pairedAttachment(session.id, `${name} screen`, role);
  const source = await child(session.id, `${name} scanner`);
  const recipient = await liveRecipient(kit.ctx, attachment);
  if (!recipient) throw new Error('Missing recipient.');
  if (settings) recipient.actor.settings = { ...recipient.actor.settings, ...settings };
  const entry = (more: Partial<ReturnType<typeof row>>) =>
    withSourceProof({ ...row(source.id), ...more });
  return { recipient, entry };
}

/** The event and the catch-up snapshot for one entry. */
async function both(
  s: Awaited<ReturnType<typeof screen>>,
  entry: Awaited<ReturnType<typeof s.entry>>,
) {
  const { kit } = fixtures;
  return {
    event: await liveRowFor(kit.ctx, s.recipient, entry),
    snapshot: await liveRowsFor(kit.ctx, s.recipient, [entry]),
  };
}

describe('Customer screen audience', () => {
  it.each(REASONS)('shows no name and no reason for %s, event and snapshot', async (reason) => {
    const s = await screen(`Customer ${reason}`, 'customer');
    for (const kind of ['refused', 'heads_up'] as const) {
      const { event, snapshot } = await both(s, await s.entry({ kind, reason, label: reason }));
      for (const json of [JSON.stringify(event), JSON.stringify(snapshot)]) {
        expect(json).not.toContain(NAME);
        expect(json).not.toContain(reason);
      }
      for (const row of [event, ...snapshot]) {
        const sub = row?.customer?.band.sub ?? null;
        expect(sub === null || SUBS.includes(sub)).toBe(true);
        expect(row?.reason ?? null).toBeNull();
      }
    }
  });
});

describe('Monitor audience', () => {
  it.each(REASONS)('Public drops %s rows, event and snapshot', async (reason) => {
    const s = await screen(`Public ${reason}`, 'desk');
    for (const kind of ['refused', 'heads_up'] as const) {
      const { event, snapshot } = await both(s, await s.entry({ kind, reason, label: reason }));
      expect(event).toBeNull();
      expect(snapshot).toEqual([]);
    }
  });

  it('Public shows an arrival with no name, photo, pass or reason', async () => {
    const s = await screen('Public ok', 'desk');
    const { event, snapshot } = await both(s, await s.entry({ reason: 'not_found' }));
    expect(snapshot).toHaveLength(1);
    for (const row of [event, snapshot[0]]) {
      expect(row).toMatchObject({ kind: 'ok', holder: null, photoUrl: null, passId: null });
      expect(row?.reason).toBeUndefined();
    }
    expect(JSON.stringify([event, snapshot])).not.toContain(NAME);
  });

  it('Staff keeps held and refused rows', async () => {
    const s = await screen('Staff', 'desk', { monitorAudience: 'staff' });
    for (const kind of ['refused', 'heads_up'] as const) {
      const { event, snapshot } = await both(s, await s.entry({ kind, label: 'x' }));
      expect(event?.kind).toBe(kind);
      expect(snapshot).toHaveLength(1);
    }
  });
});
