import { beforeAll, describe, expect, it } from 'vitest';
import { first } from '../../platform/db.ts';
import { putPassCheckIn } from '../passes/check-in.ts';
import { CHECK_IN, kit, setupActionFixture, tpl } from './act-test-fixtures.ts';
import {
  actTag,
  bindTag,
  holder,
  nextUid,
  ownedPass,
  resolveTag,
  tagsOn,
} from './tags-resolve-test-fixtures.ts';

beforeAll(async () => {
  await setupActionFixture();
  await tagsOn();
});

const passOf = async (scanId: string | null) =>
  (await first<{ pass_id: string }>(kit.env.DB, 'SELECT pass_id FROM scans WHERE id = ?', [scanId]))
    ?.pass_id;

async function setup(
  mode: 'live' | 'test',
  flow: 'auto' | 'choose',
  explicit = true,
  position = 2,
) {
  const membership = explicit
    ? tpl
    : await kit.scanTemplate('Season', {
        actions: [{ ...CHECK_IN, repeat: 'always', confirm: true }],
      });
  const templateIds = [...new Set([tpl, membership])];
  const event = await kit.event({ mode, templateIds });
  const desk = await kit.scanner({
    mode,
    eventId: event.id,
    templateIds,
    settings: { roleWithoutSignIn: 'desk', flow, tags: { confirmBasic: 'none' } },
  });
  const userId = await holder();
  const ticket = await ownedPass(tpl, userId, {}, { mode });
  for (let i = 2; i < position; i++) await ownedPass(tpl, userId, {}, { mode });
  kit.clock.advance(1);
  const member = await ownedPass(membership, userId, {}, { mode });
  if (explicit)
    await putPassCheckIn(
      kit.ctx,
      { type: 'system', id: null },
      member.id,
      { mode: 'unlimited' },
      null,
    );
  const uid = nextUid();
  await bindTag(uid, ticket, { userId });
  return { headers: desk.headers, ticket, member, uid };
}

describe('a reusable event admission keeps its confirmation without competing with a ticket', () => {
  it('rejects a confirmed pin on a one-use ticket when the holder has unlimited admission', async () => {
    const { headers, uid, ticket } = await setup('live', 'auto');
    const attempt = await actTag(headers, uid, { confirmed: true }, { passId: ticket.id });
    expect(attempt).toMatchObject({ kind: 'refused', reason: 'not_found', card: null });
    expect(
      await first(kit.env.DB, 'SELECT 1 FROM scan_gates WHERE pass_id = ?', [ticket.id]),
    ).toBeNull();
  });

  it.each([5, 9])(
    'still requires confirmation for a membership at position %i among eligible tickets',
    async (position) => {
      const { headers, uid, member, ticket } = await setup(
        'test',
        'choose',
        position === 9,
        position,
      );
      const pending = await resolveTag(headers, uid);
      expect(pending).toMatchObject({
        kind: 'heads_up',
        reason: 'check_required',
        tag: { scope: 'user' },
      });
      expect(pending.tickets).toBeUndefined();
      expect(pending.tag?.count).toBe(position <= 8 ? position : undefined);
      if (position > 8) expect(pending.tag?.passes).toBeUndefined();
      const entered = await actTag(headers, uid, { actionId: CHECK_IN.id, confirmed: true });
      expect(entered.kind).toBe('ok');
      expect(await passOf(entered.scanId)).toBe(member.id);
      expect(
        await first(kit.env.DB, 'SELECT 1 FROM scan_gates WHERE pass_id = ?', [ticket.id]),
      ).toBeNull();
    },
  );
});
