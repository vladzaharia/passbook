import { beforeAll, describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { liveRecipient } from './live-auth.ts';
import { liveCodeCue, untilOf } from './live-level2.ts';
import { liveRowFor, liveRowsFor } from './live-render.ts';
import { type SessionLiveFixtures, sessionLiveFixtures } from './session-live-test-fixtures.ts';

let fixtures: SessionLiveFixtures;
beforeAll(async () => {
  fixtures = await sessionLiveFixtures();
});

async function screenIn(name: string, customer: Record<string, unknown> = {}) {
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
  const at = (level: number | undefined) =>
    level === undefined ? recipient : { ...recipient, attachment: { ...attachment, level } };
  const entry = (more: Partial<ReturnType<typeof row>>) =>
    withSourceProof({ ...row(source.id), ...more });
  return { at, entry };
}

async function livePass(name: string) {
  const { kit } = fixtures;
  const template = await kit.scanTemplate(name, {
    actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in' }],
  });
  return kit.scanPass(template);
}

describe('customer view level 2 on the live path', () => {
  it('carries liveCode, direction, progress and until on a visible ok at level 2 only', async () => {
    const { kit } = fixtures;
    const pass = await livePass('Level two ok');
    const s = await screenIn('Level two');
    const base = await s.entry({ passId: pass.id });
    const entry = {
      ...base,
      liveCode: true as const,
      validUntil: kit.clock.now() + 2 * 60 * 60 * 1000,
      receipt: { headline: 'Stamped', sub: null, progress: { n: 3, goal: 5 } },
    };
    const two = (await liveRowFor(kit.ctx, s.at(2), entry))?.customer;
    expect(two).toMatchObject({
      screen: 'ok',
      liveCode: true,
      direction: 'in',
      progress: { n: 3, goal: 5 },
    });
    expect(two?.until).toMatch(/^Good until /);
    const one = (await liveRowFor(kit.ctx, s.at(undefined), entry))?.customer;
    for (const key of ['liveCode', 'direction', 'progress', 'until', 'partial'])
      expect(one).not.toHaveProperty(key);
    expect(one?.band.headline).toBe('Stamped');
  });

  it('gives no liveCode on a refusal, a hold, an unverified outcome or a pass that is not visible', async () => {
    const { kit } = fixtures;
    const pass = await livePass('Level two refusal');
    const s = await screenIn('Level two refusal');
    for (const more of [
      { kind: 'refused' as const },
      { kind: 'heads_up' as const, reason: 'already_done' as const },
      { kind: 'heads_up' as const, reason: 'cooldown' as const },
    ]) {
      const entry = { ...(await s.entry({ ...more, passId: pass.id })), liveCode: true as const };
      const body = (await liveRowFor(kit.ctx, s.at(2), entry))?.customer;
      expect(body).not.toHaveProperty('liveCode');
      expect(body).not.toHaveProperty('until');
    }
    const unverified = await s.entry({ passId: pass.id });
    expect((await liveRowFor(kit.ctx, s.at(2), unverified))?.customer).not.toHaveProperty(
      'liveCode',
    );
    const hidden = { ...(await s.entry({})), liveCode: true as const };
    expect((await liveRowFor(kit.ctx, s.at(2), hidden))?.customer).not.toHaveProperty('liveCode');
  });

  it('reads a staff-decided heads-up as hold at level 2 and as the refusal at level 1', async () => {
    const { kit } = fixtures;
    const pass = await livePass('Level two hold');
    const s = await screenIn('Level two hold');
    const entry = await s.entry({ kind: 'heads_up', reason: 'already_done', passId: pass.id });
    const two = (await liveRowFor(kit.ctx, s.at(2), entry))?.customer;
    expect(two).toMatchObject({ screen: 'hold', band: { headline: 'Already in', sub: null } });
    expect(JSON.stringify(two)).not.toContain('Private name');
    const old = (await liveRowFor(kit.ctx, s.at(undefined), entry))?.customer;
    expect(old).toMatchObject({ screen: 'see_desk', band: { headline: 'Please see the desk' } });
    const cooldown = await s.entry({ kind: 'heads_up', reason: 'cooldown', passId: pass.id });
    expect((await liveRowFor(kit.ctx, s.at(2), cooldown))?.customer?.screen).toBe('see_desk');
  });

  it('says the session words on ok and refusal', async () => {
    const { kit } = fixtures;
    const pass = await livePass('Level two words');
    const s = await screenIn('Level two words', {
      verdict: { words: { in: 'Welcome in', out: 'Safe trip', desk: 'Ask us' } },
    });
    expect(
      (await liveRowFor(kit.ctx, s.at(2), await s.entry({ passId: pass.id })))?.customer?.band
        .headline,
    ).toBe('Welcome in');
    expect(
      (await liveRowFor(kit.ctx, s.at(2), await s.entry({ passId: pass.id, direction: 'out' })))
        ?.customer?.band.headline,
    ).toBe('Safe trip');
    expect(
      (await liveRowFor(kit.ctx, s.at(2), await s.entry({ kind: 'refused' })))?.customer?.band
        .headline,
    ).toBe('Ask us');
  });
});

describe('a catch-up replay of a customer verdict', () => {
  it('sends a row older than the longest hold without its customer body, and a fresh one with it', async () => {
    const { kit } = fixtures;
    const pass = await livePass('Replay stale');
    const s = await screenIn('Replay stale');
    const base = await s.entry({ passId: pass.id });
    const now = kit.clock.now();
    const aged = (ms: number) => ({ ...base, row: { ...base.row, at: now - ms } });
    const stale = aged(9_000);
    const fresh = aged(1_000);
    const recipient = s.at(2);

    const [replayedStale] = await liveRowsFor(kit.ctx, recipient, [stale], { replay: true });
    expect(replayedStale).toBeDefined();
    expect(replayedStale).not.toHaveProperty('customer');
    expect(replayedStale?.holder).toBeNull();

    const [replayedFresh] = await liveRowsFor(kit.ctx, recipient, [fresh], { replay: true });
    expect(replayedFresh?.customer?.screen).toBe('ok');

    const [live] = await liveRowsFor(kit.ctx, recipient, [stale]);
    expect(live?.customer?.screen).toBe('ok');
  });
});

describe('liveCodeCue', () => {
  it('is set only by a verified LiveCode', () => {
    expect(liveCodeCue('verified')).toEqual({ liveCode: true });
    for (const other of ['unverified', 'other', undefined] as const)
      expect(liveCodeCue(other)).toEqual({});
  });
});

describe('untilOf', () => {
  const noon = Date.UTC(2026, 11, 6, 20, 0);
  it('reads the same-day time in the org zone and a later day as a date', () => {
    expect(untilOf(noon + 60 * 60 * 1000, noon, 'America/Los_Angeles')).toBe('Good until 1:00 PM');
    expect(untilOf(noon + 3 * 24 * 60 * 60 * 1000, noon, 'America/Los_Angeles')).toBe(
      'Good until Dec 9',
    );
  });
  it('is absent when past, unbounded or unreadable zone falls back', () => {
    expect(untilOf(null, noon, 'UTC')).toBeNull();
    expect(untilOf(noon - 1, noon, 'UTC')).toBeNull();
    expect(untilOf(noon + 60 * 60 * 1000, noon, 'Not/AZone')).toMatch(/^Good until /);
  });
});
