import { beforeAll, describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { liveRecipient } from './live-auth.ts';
import { liveRowFor } from './live-render.ts';
import { type SessionLiveFixtures, sessionLiveFixtures } from './session-live-test-fixtures.ts';

let fixtures: SessionLiveFixtures;
beforeAll(async () => {
  fixtures = await sessionLiveFixtures();
});

async function customerIn(name: string, customer: Record<string, unknown>) {
  const { kit, parent, child, pairedAttachment, withSourceProof, row } = fixtures;
  const session = await parent(name);
  const stored = await first<{ settings: string }>(
    kit.env.DB,
    'SELECT settings FROM scanning_sessions WHERE id=?',
    [session.id],
  );
  await run(kit.env.DB, 'UPDATE scanning_sessions SET settings=? WHERE id=?', [
    JSON.stringify({ ...JSON.parse(stored?.settings ?? '{}'), customer }),
    session.id,
  ]);
  const attachment = await pairedAttachment(session.id, `${name} visitor`, 'customer');
  const source = await child(session.id, `${name} scanner`);
  const recipient = await liveRecipient(kit.ctx, attachment);
  if (!recipient) throw new Error('Missing customer recipient.');
  const entry = (more: Partial<ReturnType<typeof row>>) =>
    withSourceProof({ ...row(source.id), ...more });
  return { recipient, entry, source };
}

describe('session customer settings', () => {
  it('reads the session refused line, and falls back to the default', async () => {
    const { kit } = fixtures;
    const custom = await customerIn('Custom refusal', { refusedLine: 'Ask inside' });
    const refused = await custom.entry({ kind: 'refused', label: 'Not accepted' });
    expect((await liveRowFor(kit.ctx, custom.recipient, refused))?.customer?.band.headline).toBe(
      'Ask inside',
    );
    const plain = await customerIn('Plain refusal', {});
    expect(
      (await liveRowFor(kit.ctx, plain.recipient, await plain.entry({ kind: 'heads_up' })))
        ?.customer?.band.headline,
    ).toBe('Please see the desk');
  });

  it('carries the session welcome on the customer view', async () => {
    const { kit } = fixtures;
    const custom = await customerIn('Custom welcome', { welcome: 'Hi, scan in' });
    const ready = await custom.entry({ kind: 'ready' });
    expect((await liveRowFor(kit.ctx, custom.recipient, ready))?.customer?.welcome).toBe(
      'Hi, scan in',
    );
    const plain = await customerIn('Plain welcome', {});
    const row = await liveRowFor(kit.ctx, plain.recipient, await plain.entry({ kind: 'ready' }));
    expect(row?.customer?.welcome).toBeUndefined();
  });

  it('drops the desk card when the session hides it', async () => {
    const { kit } = fixtures;
    const hidden = await customerIn('No ready', { showReady: false });
    expect(
      await liveRowFor(kit.ctx, hidden.recipient, await hidden.entry({ kind: 'ready' })),
    ).toBeNull();
    const shown = await customerIn('Ready', {});
    expect(
      (await liveRowFor(kit.ctx, shown.recipient, await shown.entry({ kind: 'ready' })))?.customer
        ?.screen,
    ).toBe('ready');
  });

  it('keeps the receipt headline always, and its balance only while the session shows amounts', async () => {
    const { kit } = fixtures;
    const template = await kit.scanTemplate('Receipt balance', {
      actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in' }],
    });
    const pass = await kit.scanPass(template);
    const receipt = { headline: 'Paid $12.00', sub: 'Balance $30.50', balance: true as const };
    for (const [name, customer, sub] of [
      ['Amounts shown', {}, 'Balance $30.50'],
      ['Amounts hidden', { showDraft: false }, null],
    ] as const) {
      const c = await customerIn(name, customer);
      const entry = { ...(await c.entry({ passId: pass.id })), receipt };
      const body = await liveRowFor(kit.ctx, c.recipient, entry);
      expect(body?.customer?.band).toEqual({ headline: 'Paid $12.00', sub });
    }
  });

  it('never greets without a visible pass, and shows nothing but the band', async () => {
    const { kit } = fixtures;
    const session = await customerIn('Anonymous', { greet: true });
    const body = await liveRowFor(kit.ctx, session.recipient, await session.entry({}));
    expect(body?.customer).toMatchObject({ greet: null, chips: [], panel: null, lines: [] });
    expect(JSON.stringify(body)).not.toContain('Private name');
  });

  it('names no one and gives no reason on a held or refused row, even when greeting', async () => {
    const { kit } = fixtures;
    const session = await customerIn('Greeting', { greet: true });
    const template = await kit.scanTemplate('Greeting named', {
      actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in' }],
      display: { v: 1, holder: '{{inputs.memberName}}', header: {}, panels: [] },
    });
    const pass = await kit.scanPass(template);
    for (const kind of ['refused', 'heads_up'] as const) {
      const entry = await session.entry({
        kind,
        reason: 'suspended',
        label: 'Suspended',
        passId: pass.id,
      });
      expect(entry.row.holder).toBe('Anna Popescu');
      const body = await liveRowFor(kit.ctx, session.recipient, entry);
      expect(JSON.stringify(body)).not.toContain('Anna Popescu');
      expect(JSON.stringify(body)).not.toContain('suspended');
      expect(body?.customer?.band.sub ?? null).toBeNull();
    }
  });
});
