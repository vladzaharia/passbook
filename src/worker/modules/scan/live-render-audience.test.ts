import { beforeAll, describe, expect, it } from 'vitest';
import { ScanReasonSchema } from '../../../shared/contracts/scan-reasons.ts';
import type { ScanDeviceOverrides } from '../../../shared/contracts/scanning-sessions.ts';
import { SCAN_REASON_COPY } from '../../../shared/copy/scan.ts';
import { CUSTOMER_REASON_SUB } from '../../../shared/copy/scan-customer.ts';
import { first, run } from '../../platform/db.ts';
import { liveRecipient } from './live-auth.ts';
import { liveRowFor, liveRowsFor } from './live-render.ts';
import { identityOf } from './live-render-audience.ts';
import { type SessionLiveFixtures, sessionLiveFixtures } from './session-live-test-fixtures.ts';

let fixtures: SessionLiveFixtures;
beforeAll(async () => {
  fixtures = await sessionLiveFixtures();
});

const NAME = 'Anna Popescu';
const REASONS = ScanReasonSchema.options.filter((r) => r !== 'choose');
const SUBS = Object.values(CUSTOMER_REASON_SUB).filter((s): s is string => s !== null);
const strings = (v: unknown): string[] =>
  typeof v === 'string'
    ? [v]
    : Array.isArray(v)
      ? v.flatMap(strings)
      : v && typeof v === 'object'
        ? Object.values(v).flatMap(strings)
        : [];

async function screen(
  name: string,
  role: 'customer' | 'desk',
  options: {
    settings?: object;
    session?: object;
    overrides?: ScanDeviceOverrides;
    /** A role the Monitor reads with, so a visible pass would show its name. */
    reads?: 'desk';
  } = {},
) {
  const { kit, parent, child, pairedAttachment, withSourceProof, row } = fixtures;
  const session = await parent(name);
  if (options.session) {
    const stored = await first<{ settings: string }>(
      kit.env.DB,
      'SELECT settings FROM scanning_sessions WHERE id=?',
      [session.id],
    );
    await run(kit.env.DB, 'UPDATE scanning_sessions SET settings=? WHERE id=?', [
      JSON.stringify({ ...JSON.parse(stored?.settings ?? '{}'), ...options.session }),
      session.id,
    ]);
  }
  const attachment = await pairedAttachment(session.id, `${name} screen`, role, options.overrides);
  const source = await child(session.id, `${name} scanner`);
  const recipient = await liveRecipient(kit.ctx, attachment);
  if (!recipient) throw new Error('Missing recipient.');
  if (options.settings)
    recipient.actor.settings = { ...recipient.actor.settings, ...options.settings };
  if (options.reads) recipient.actor.role = options.reads;
  // A live pass whose holder is named by a role, so a row that survives would carry the name.
  const template = await kit.scanTemplate(`${name} template`, {
    actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in' }],
    display: { v: 1, holder: '{{inputs.memberName}}', header: {}, panels: [] },
  });
  const pass = await kit.scanPass(template);
  const entry = (more: Partial<ReturnType<typeof row>>) =>
    withSourceProof({ ...row(source.id), passId: pass.id, ...more });
  return { recipient, entry };
}

/** Sets the network lock the recipient's scanner row carries. */
function lock(s: Awaited<ReturnType<typeof screen>>, cidrs: string[]) {
  const scanner = s.recipient.actor.scanner;
  if (!scanner) throw new Error('Missing scanner.');
  scanner.settings = JSON.stringify({ ...JSON.parse(scanner.settings), network: { cidrs } });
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
    const s = await screen(`Customer ${reason}`, 'customer', {
      session: { customer: { greet: true } },
    });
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
        // No string of the customer's view is a staff headline or sub, unless it is a line a customer may see.
        const shown = strings(row?.customer);
        const staff = SCAN_REASON_COPY[reason];
        for (const line of [staff.headline, staff.sub]) {
          if (SUBS.includes(line)) continue;
          expect(shown, line).not.toContain(line);
        }
      }
    }
  });
});

describe('Monitor audience', () => {
  it.each(REASONS)('Public drops %s rows, event and snapshot', async (reason) => {
    const s = await screen(`Public ${reason}`, 'desk', { reads: 'desk' });
    for (const kind of ['refused', 'heads_up'] as const) {
      const { event, snapshot } = await both(s, await s.entry({ kind, reason, label: reason }));
      expect(event).toBeNull();
      expect(snapshot).toEqual([]);
    }
  });

  it('Public shows an arrival with no name, photo, pass or reason', async () => {
    const s = await screen('Public ok', 'desk', { reads: 'desk' });
    const { event, snapshot } = await both(s, await s.entry({ reason: 'not_found' }));
    expect(snapshot).toHaveLength(1);
    for (const row of [event, snapshot[0]]) {
      expect(row).toMatchObject({ kind: 'ok', holder: null, photoUrl: null, passId: null });
      expect(row?.reason).toBeUndefined();
    }
    expect(JSON.stringify([event, snapshot])).not.toContain(NAME);
  });

  it('Public drops ready and undo rows', async () => {
    const s = await screen('Public ready', 'desk', { reads: 'desk' });
    for (const kind of ['ready', 'undo'] as const) {
      const { event, snapshot } = await both(s, await s.entry({ kind, label: kind }));
      expect(event, kind).toBeNull();
      expect(snapshot, kind).toEqual([]);
    }
  });

  it('Public strips the override handle and the out cause from an arrival', async () => {
    const s = await screen('Public handles', 'desk', { reads: 'desk' });
    const more = { overrideOf: 'scan-1', outCause: 'auto' } as never;
    const staff = await screen('Staff handles', 'desk', {
      settings: { monitorAudience: 'staff' },
      reads: 'desk',
    });
    expect((await both(staff, await staff.entry(more))).event).toMatchObject({
      overrideOf: 'scan-1',
      outCause: 'auto',
    });
    const { event, snapshot } = await both(s, await s.entry(more));
    for (const row of [event, snapshot[0]]) {
      expect(row).toMatchObject({ kind: 'ok' });
      for (const key of ['overrideOf', 'outCause']) expect(row).not.toHaveProperty(key);
    }
  });

  it('Staff keeps held and refused rows', async () => {
    const s = await screen('Staff', 'desk', { settings: { monitorAudience: 'staff' } });
    for (const kind of ['refused', 'heads_up'] as const) {
      const { event, snapshot } = await both(s, await s.entry({ kind, label: 'x' }));
      expect(event?.kind).toBe(kind);
      expect(snapshot).toHaveLength(1);
    }
  });

  it('Staff sees the holder, so the Public checks can fail', async () => {
    const s = await screen('Staff name', 'desk', {
      settings: { monitorAudience: 'staff' },
      reads: 'desk',
    });
    lock(s, ['203.0.113.0/24']);
    const { event, snapshot } = await both(s, await s.entry({}));
    expect(event?.holder).toBe(NAME);
    expect(snapshot[0]?.holder).toBe(NAME);
    expect(event?.passId).not.toBeNull();
  });

  it('Staff with nobody signed in and no lock gets initials and no photo', async () => {
    const s = await screen('Staff unlocked', 'desk', { settings: { monitorAudience: 'staff' } });
    const { event, snapshot } = await both(s, await s.entry({}));
    for (const row of [event, snapshot[0]]) {
      expect(row?.holder).toBe('A. P.');
      expect(row?.photoUrl).toBeNull();
    }
  });

  it('Staff with nobody signed in and a lock gets the name, and loses it when the lock is lifted', async () => {
    const s = await screen('Staff locked', 'desk', { settings: { monitorAudience: 'staff' } });
    const entry = await s.entry({});
    lock(s, ['203.0.113.0/24']);
    expect((await liveRowFor(fixtures.kit.ctx, s.recipient, entry))?.holder).toBe(NAME);
    lock(s, []);
    expect((await liveRowFor(fixtures.kit.ctx, s.recipient, entry))?.holder).toBe('A. P.');
  });

  it('an admin viewer with no lock gets the full name', async () => {
    const s = await screen('Staff admin', 'desk', { settings: { monitorAudience: 'staff' } });
    expect(identityOf(s.recipient)).toBe('initials');
    expect(
      identityOf({ ...s.recipient, actor: { ...s.recipient.actor, principal: 'admin' } }),
    ).toBe('full');
  });

  it('the device override wins over the session, both ways', async () => {
    const cases = [
      ['Device public', { monitorAudience: 'staff' }, { monitorAudience: 'public' }, 'public'],
      ['Device staff', { monitorAudience: 'public' }, { monitorAudience: 'staff' }, 'staff'],
    ] as const;
    for (const [name, session, overrides, audience] of cases) {
      const s = await screen(name, 'desk', { session, overrides });
      const refused = await s.entry({ kind: 'refused', reason: 'expired', label: 'x' });
      const { event, snapshot } = await both(s, refused);
      expect(event === null).toBe(audience === 'public');
      expect(snapshot).toHaveLength(audience === 'public' ? 0 : 1);
    }
  });
});
