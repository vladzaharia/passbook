import { beforeAll, describe, expect, it } from 'vitest';
import { first } from '../../platform/db.ts';
import { putPassCheckIn } from '../passes/check-in.ts';
import { act, CHECK_IN, kit, out, setupActionFixture, tpl } from './act-test-fixtures.ts';
import { afterBatch } from './batch-interceptor-test-support.ts';
import {
  actTag,
  bindTag,
  holder,
  nextUid,
  ownedPass,
  resolveTag,
  tagsOn,
} from './tags-resolve-test-fixtures.ts';
import { codeOf } from './test-kit.ts';
import { tripsFrom } from './trips-test-support.ts';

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
  const issueTicket = async () => {
    const pass = await ownedPass(tpl, userId, {}, { mode });
    if (mode === 'test' && explicit)
      await putPassCheckIn(
        kit.ctx,
        { type: 'system', id: null },
        pass.id,
        { mode: 'single' },
        null,
      );
    return pass;
  };
  const ticket = await issueTicket();
  for (let i = 2; i < position; i++) await issueTicket();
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
  return { headers: desk.headers, ticket, member, uid, templateIds, event };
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

  it('cannot admit a daily member twice when another reader wins after selection', async () => {
    const { headers, uid, ticket, member, event, templateIds } = await setup('test', 'choose');
    const otherDesk = await kit.scanner({
      mode: 'test',
      templateIds,
      eventId: event.id,
      settings: { roleWithoutSignIn: 'desk' },
    });
    await putPassCheckIn(kit.ctx, { type: 'system', id: null }, member.id, { mode: 'daily' }, null);
    const request = { actionId: CHECK_IN.id, confirmed: true };
    const { result, fired } = await afterBatch(
      kit.env,
      'WITH selected_event(id)',
      async () => {
        const other = await out(await act(otherDesk.headers, codeOf(member), request));
        expect(other.kind).toBe('ok');
      },
      () => actTag(headers, uid, request),
    );
    expect(fired).toBe(true);
    expect(result.kind).not.toBe('ok');
    expect(
      await first(kit.env.DB, "SELECT count(*) AS n FROM scans WHERE pass_id=? AND outcome='ok'", [
        member.id,
      ]),
    ).toEqual({ n: 1 });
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
      let pending!: Awaited<ReturnType<typeof resolveTag>>;
      const history = await tripsFrom(kit.env, 'WITH selected_event(id)', async () => {
        pending = await resolveTag(headers, uid);
      });
      if (position === 9) {
        // From the first history query through the complete response. Selection used to take
        // one round trip per candidate before the independent check of the winning pass.
        expect(history.trips).toBeGreaterThan(0);
        expect(history.trips).toBeLessThanOrEqual(4);
      }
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
