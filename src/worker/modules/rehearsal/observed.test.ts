import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import {
  fixtures,
  makeOrg,
  makePass,
  makeSession,
  makeTemplate,
  makeUser,
} from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { harness, type TestHarness } from '../auth/test-support.ts';

const PASS_LESSON = 'manage-a-pass';
const MSG_LESSON = 'send-messages';

let h: TestHarness;
const f = () => fixtures(h.env, h.clock);
beforeEach(async () => {
  h = await harness();
});
afterEach(() => h.restore());

async function join(userId: string, orgId: string) {
  const fx = f();
  const invitationId = fx.ids.id();
  const now = h.clock.now();
  const roles = JSON.stringify(['org_admin']);
  await run(
    h.env.DB,
    `INSERT INTO org_invitations
      (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
     SELECT ?, ?, primary_email, ?, ?, ?, ?, ? FROM users WHERE id = ?`,
    [invitationId, orgId, roles, fx.ids.token(), now, now + 3600_000, now, userId],
  );
  await run(
    h.env.DB,
    `INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [fx.ids.id(), orgId, userId, invitationId, roles, now],
  );
}

async function setup(lessonId: string, start = true) {
  const org = await makeOrg(f());
  const user = await makeUser(f());
  await join(user.id, org.id);
  const s = await makeSession(f(), { userId: user.id, roles: ['user', 'console'] });
  const test = { ...s.headers, 'x-passbook-mode': 'test' };
  if (start) {
    const started = await h.call(`/api/v1/me/tours/${lessonId}?orgId=${org.id}`, {
      method: 'PUT',
      headers: test,
      json: { status: 'started', step: 0, version: 1, chapter: 0, context: null },
    });
    expect(started.status).toBe(200);
    h.clock.set(h.clock.now() + 1000);
  }
  await run(
    h.env.DB,
    `INSERT INTO rehearsal_practice (org_id, user_id, lesson_id, piece, entity_kind, entity_id, created_at)
     VALUES (?, ?, ?, 'template', 'template', 'kt', ?)`,
    [org.id, user.id, lessonId, h.clock.now()],
  );
  return { org, user, test };
}
type Ctx = Awaited<ReturnType<typeof setup>>;

const observed = (c: Ctx, lessonId: string, kind: string, headers = c.test) =>
  h.call(`/api/v1/practice/observed?orgId=${c.org.id}&lessonId=${lessonId}&kind=${kind}`, {
    headers,
  });
const items = async (c: Ctx, lessonId: string, kind: string) =>
  (
    (await (await observed(c, lessonId, kind)).json()) as {
      items: { id: string; type: string; state: string | null }[];
    }
  ).items;

async function kitPass(c: Ctx) {
  const template = makeTemplate({ id: f().ids.id(), orgId: c.org.id });
  const pass = await makePass(f(), {
    orgId: c.org.id,
    template: template.resolved,
    mode: 'test',
    createdBy: c.user.id,
  });
  await run(
    h.env.DB,
    `INSERT INTO rehearsal_practice (org_id, user_id, lesson_id, piece, entity_kind, entity_id, created_at)
     VALUES (?, ?, ?, 'pass:alex', 'pass', ?, ?)`,
    [c.org.id, c.user.id, PASS_LESSON, pass.id, h.clock.now()],
  );
  return pass;
}

const audit = (c: Ctx, passId: string, action: string, actor = c.user.id, at = h.clock.now()) =>
  run(
    h.env.DB,
    `INSERT INTO audit_log (at, org_id, actor_type, actor_id, action, target_type, target_id)
     VALUES (?, ?, 'user', ?, ?, 'pass', ?)`,
    [at, c.org.id, actor, action, passId],
  );

const broadcast = (
  c: Ctx,
  id: string,
  kind: string,
  state: string,
  by: string,
  at = h.clock.now(),
  templateIds: string[] = ['kt'],
) =>
  run(
    h.env.DB,
    `INSERT INTO broadcasts (id, org_id, mode, kind, name, state, target, patch, created_by_type, created_by_id, created_at)
     VALUES (?, ?, 'test', ?, 'Practice', ?, ?, '{"message":"m"}', 'user', ?, ?)`,
    [id, c.org.id, kind, state, JSON.stringify({ templateIds }), by, at],
  );

const rule = (c: Ctx, id: string, templateIds: string[] = ['kt']) =>
  run(
    h.env.DB,
    `INSERT INTO message_rules (id, org_id, mode, name, state, template_ids, anchor_kind, offset_amount, offset_unit, offset_when, time_zone, message, created_by_type, created_by_id, created_at, edited_at)
     VALUES (?, ?, 'test', 'R', 'on', ?, 'last_scan', 1, 'day', 'after', 'America/Los_Angeles', 'm', 'user', ?, ?, ?)`,
    [id, c.org.id, JSON.stringify(templateIds), c.user.id, h.clock.now(), h.clock.now()],
  );

describe('observed pass actions', () => {
  it('reports the learner own audited actions on their kit passes since the start', async () => {
    const c = await setup(PASS_LESSON);
    const pass = await kitPass(c);
    await audit(c, pass.id, 'pass.update');
    await audit(c, pass.id, 'pass.rotate_link');
    await audit(c, pass.id, 'pass.void');
    await audit(c, pass.id, 'pass.unvoid');
    const types = (await items(c, PASS_LESSON, 'pass-action')).map((i) => i.type).sort();
    expect(types).toEqual(['edit', 'rotate', 'unvoid', 'void']);
  });

  it('ignores actions before the start, by someone else, or on a pass that is not theirs', async () => {
    const c = await setup(PASS_LESSON);
    const pass = await kitPass(c);
    await audit(c, pass.id, 'pass.update', c.user.id, h.clock.now() - 5000);
    await audit(c, pass.id, 'pass.void', 'someone-else');
    const other = await makePass(f(), {
      orgId: c.org.id,
      template: makeTemplate({ id: f().ids.id(), orgId: c.org.id }).resolved,
      mode: 'test',
      createdBy: c.user.id,
    });
    await audit(c, other.id, 'pass.update');
    expect(await items(c, PASS_LESSON, 'pass-action')).toEqual([]);
  });

  it('reports a device update the learner requested on a kit pass', async () => {
    const c = await setup(PASS_LESSON);
    const pass = await kitPass(c);
    await audit(c, pass.id, 'pass.refresh');
    expect((await items(c, PASS_LESSON, 'pass-action')).map((i) => i.type)).toEqual(['update']);
  });

  it('is empty before the lesson is started', async () => {
    const c = await setup(PASS_LESSON, false);
    const pass = await kitPass(c);
    await audit(c, pass.id, 'pass.update');
    expect(await items(c, PASS_LESSON, 'pass-action')).toEqual([]);
  });
});

describe('observed messages', () => {
  it('reports only the learner own Test messages and rules created since the start', async () => {
    const c = await setup(MSG_LESSON);
    await broadcast(c, 'b-mine', 'message', 'sent', c.user.id);
    await broadcast(c, 'b-old', 'message', 'sent', c.user.id, h.clock.now() - 5000);
    await broadcast(c, 'b-other', 'message', 'sent', 'someone-else');
    await rule(c, 'r-mine');
    expect(await items(c, MSG_LESSON, 'broadcast')).toEqual([
      expect.objectContaining({ id: 'b-mine', type: 'message', state: 'sent' }),
    ]);
    expect(await items(c, MSG_LESSON, 'message-rule')).toEqual([
      expect.objectContaining({ id: 'r-mine', type: 'rule', state: 'on' }),
    ]);
  });
});

describe('observed messages need the learner own template', () => {
  const mark = (c: Ctx, kind: string, id: string) =>
    h.call(`/api/v1/practice/items?orgId=${c.org.id}`, {
      method: 'POST',
      headers: c.test,
      json: { lessonId: MSG_LESSON, kind, id },
    });

  it('does not tick or mark a message to a colleague template or a real Test template', async () => {
    const c = await setup(MSG_LESSON);
    await broadcast(c, 'b-colleague', 'message', 'sent', c.user.id, h.clock.now(), [
      'colleague-kit',
    ]);
    await broadcast(c, 'b-real', 'message', 'sent', c.user.id, h.clock.now(), ['kt', 'real-test']);
    await broadcast(c, 'b-none', 'message', 'sent', c.user.id, h.clock.now(), []);
    await rule(c, 'r-real', ['real-test']);
    expect(await items(c, MSG_LESSON, 'broadcast')).toEqual([]);
    expect(await items(c, MSG_LESSON, 'message-rule')).toEqual([]);
    for (const [kind, id] of [
      ['broadcast', 'b-colleague'],
      ['broadcast', 'b-real'],
      ['broadcast', 'b-none'],
      ['message-rule', 'r-real'],
    ] as const)
      await expectProblem(await mark(c, kind, id), 404, 'PRACTICE_NOT_FOUND');
  });

  it('does not count rule test-sends, retries or child rows as sends', async () => {
    const c = await setup(MSG_LESSON);
    await broadcast(c, 'b-own', 'message', 'sent', c.user.id);
    for (const col of ['rule_id', 'parent_id', 'retry_of']) {
      await broadcast(c, `b-${col}`, 'message', 'sent', c.user.id);
      await run(h.env.DB, `UPDATE broadcasts SET ${col} = ? WHERE id = ?`, [
        col === 'parent_id' ? 'b-own' : 'x',
        `b-${col}`,
      ]);
    }
    expect((await items(c, MSG_LESSON, 'broadcast')).map((i) => i.id)).toEqual(['b-own']);
  });
});

describe('observed refusals', () => {
  it('refuses Live and a kind the lesson does not watch', async () => {
    const c = await setup(MSG_LESSON);
    await expectProblem(
      await observed(c, MSG_LESSON, 'broadcast', { ...c.test, 'x-passbook-mode': 'live' }),
      409,
      'PRACTICE_TEST_ONLY',
    );
    await expectProblem(await observed(c, MSG_LESSON, 'pass-action'), 422, 'PRACTICE_NOT_OBSERVED');
    await expectProblem(await observed(c, PASS_LESSON, 'broadcast'), 422, 'PRACTICE_NOT_OBSERVED');
  });
});

describe('practice message kinds', () => {
  const mark = (c: Ctx, kind: string, id: string, headers = c.test) =>
    h.call(`/api/v1/practice/items?orgId=${c.org.id}`, {
      method: 'POST',
      headers,
      json: { lessonId: MSG_LESSON, kind, id },
    });
  const discard = async (c: Ctx, lessonId = MSG_LESSON) =>
    (await (
      await h.call(`/api/v1/practice/discard?orgId=${c.org.id}`, {
        method: 'POST',
        headers: c.test,
        json: { lessonId },
      })
    ).json()) as { discarded: number; failed: unknown[] };
  const state = async (table: string, id: string) =>
    (
      await h.env.DB.prepare(`SELECT state FROM ${table} WHERE id = ?`).bind(id).first<{
        state: string;
      }>()
    )?.state;

  it('cancels a draft or scheduled message on discard and keeps a sent one as history', async () => {
    const c = await setup(MSG_LESSON);
    await broadcast(c, 'b-draft', 'message', 'draft', c.user.id);
    await broadcast(c, 'b-sent', 'message', 'sent', c.user.id);
    expect((await mark(c, 'broadcast', 'b-draft')).status).toBe(200);
    expect((await mark(c, 'broadcast', 'b-sent')).status).toBe(200);
    // two marked messages and the kit template row
    expect(await discard(c)).toEqual({ discarded: 3, failed: [] });
    expect(await state('broadcasts', 'b-draft')).toBe('cancelled');
    expect(await state('broadcasts', 'b-sent')).toBe('sent');
  });

  it('deletes a practice automatic message on discard', async () => {
    const c = await setup(MSG_LESSON);
    await rule(c, 'r1');
    expect((await mark(c, 'message-rule', 'r1')).status).toBe(200);
    expect(await discard(c)).toEqual({ discarded: 2, failed: [] });
    expect(await state('message_rules', 'r1')).toBeUndefined();
  });

  it('discard stops an unmarked draft, scheduled message and rule to the kit template, not others', async () => {
    const c = await setup(MSG_LESSON);
    await broadcast(c, 'b-unmarked', 'message', 'scheduled', c.user.id);
    await broadcast(c, 'b-elsewhere-tpl', 'message', 'draft', c.user.id, h.clock.now(), [
      'real-test',
    ]);
    await rule(c, 'r-sweep-kit');
    await rule(c, 'r-sweep-real', ['real-test']);
    await discard(c);
    expect(await state('broadcasts', 'b-unmarked')).toBe('cancelled');
    expect(await state('broadcasts', 'b-elsewhere-tpl')).toBe('draft');
    expect(await state('message_rules', 'r-sweep-kit')).toBeUndefined();
    expect(await state('message_rules', 'r-sweep-real')).toBe('on');
  });

  it('leaves a colleague message to my kit template, and my message to my kit and a real template', async () => {
    const c = await setup(MSG_LESSON);
    const colleague = await makeUser(f());
    await join(colleague.id, c.org.id);
    await broadcast(c, 'b-sweep-colleague', 'message', 'scheduled', colleague.id);
    await broadcast(c, 'b-sweep-mixed', 'message', 'draft', c.user.id, h.clock.now(), [
      'kt',
      'real-test',
    ]);
    await discard(c);
    expect(await state('broadcasts', 'b-sweep-colleague')).toBe('scheduled');
    expect(await state('broadcasts', 'b-sweep-mixed')).toBe('draft');
  });

  it('sweeps an unmarked message when another lesson discards the kit template', async () => {
    const c = await setup(PASS_LESSON);
    await broadcast(c, 'b-stray', 'message', 'scheduled', c.user.id);
    await rule(c, 'r-stray');
    await discard(c, PASS_LESSON);
    expect(await state('broadcasts', 'b-stray')).toBe('cancelled');
    expect(await state('message_rules', 'r-stray')).toBeUndefined();
  });

  it('does not find a Live message or another organization one', async () => {
    const c = await setup(MSG_LESSON);
    const other = await setup(MSG_LESSON);
    await broadcast(other, 'b-elsewhere', 'message', 'draft', other.user.id);
    await run(
      h.env.DB,
      `INSERT INTO broadcasts (id, org_id, mode, kind, name, state, target, patch, created_by_type, created_by_id, created_at)
       VALUES ('b-live', ?, 'live', 'message', 'L', 'draft', '{}', '{}', 'user', ?, ?)`,
      [c.org.id, c.user.id, h.clock.now()],
    );
    for (const id of ['b-live', 'b-elsewhere'])
      await expectProblem(await mark(c, 'broadcast', id), 404, 'PRACTICE_NOT_FOUND');
  });
});
