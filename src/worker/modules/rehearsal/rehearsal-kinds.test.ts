import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import {
  fixtures,
  makeOrg,
  makePass,
  makeSession,
  makeTemplate,
  makeUser,
  persistTemplate,
} from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { harness, type TestHarness } from '../auth/test-support.ts';

// rehearsal-sample is held back in production; these tests run it, and only the quickstart marker stays on.
vi.mock('../../../shared/blocked-markers.ts', async (orig) => ({
  ...(await orig<typeof import('../../../shared/blocked-markers.ts')>()),
  blockedNow: (until?: string) => until === 'marker:workbench-lesson-host',
}));

// A fixture pass has no buildable template, so the passes service's own void-and-delete is stood in for;
// it removes the row, which is what the kind relies on. The real path is covered by the passes suite.
vi.mock('../passes/service.ts', async (original) => ({
  ...(await original<typeof import('../passes/service.ts')>()),
  deletePass: async (ctx: { env: { DB: D1Database } }, _actor: unknown, id: string) => {
    await ctx.env.DB.prepare('DELETE FROM passes WHERE id = ?').bind(id).run();
  },
}));

const LESSON = 'rehearsal-sample';

let h: TestHarness;
const f = () => fixtures(h.env, h.clock);
beforeEach(async () => {
  h = await harness();
});
afterEach(() => h.restore());

async function join(userId: string, orgId: string, role: string) {
  const fx = f();
  const invitationId = fx.ids.id();
  const now = h.clock.now();
  const roles = JSON.stringify([role]);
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

/** A member (an admin unless told) who has started the lesson, with the clock moved past the start. */
async function setup(role = 'org_admin') {
  const org = await makeOrg(f());
  const user = await makeUser(f());
  await join(user.id, org.id, role);
  const s = await makeSession(f(), { userId: user.id, roles: ['user', 'console'] });
  const test = { ...s.headers, 'x-passbook-mode': 'test' };
  const started = await h.call(`/api/v1/me/tours/${LESSON}?orgId=${org.id}`, {
    method: 'PUT',
    headers: test,
    json: { status: 'started', step: 0, version: 1, chapter: 0, context: null },
  });
  expect(started.status).toBe(200);
  h.clock.set(h.clock.now() + 1000);
  return { org, user, test };
}
type Ctx = Awaited<ReturnType<typeof setup>>;

const post = (c: Ctx, path: string, json: object, headers: Record<string, string> = c.test) =>
  h.call(`/api/v1/practice${path}?orgId=${c.org.id}`, { method: 'POST', headers, json });
const mark = (c: Ctx, kind: string, id: string) =>
  post(c, '/items', { lessonId: LESSON, kind, id });
const discard = async (c: Ctx) =>
  (await (await post(c, '/discard', { lessonId: LESSON })).json()) as {
    discarded: number;
    failed: { kind: string; id: string; reason: string }[];
  };
const rows = async (c: Ctx) =>
  (
    await h.env.DB.prepare('SELECT COUNT(*) AS n FROM rehearsal_practice WHERE org_id = ?')
      .bind(c.org.id)
      .first<{ n: number }>()
  )?.n;

async function testPass(c: Ctx, mode: 'test' | 'live' = 'test', createdBy: string = c.user.id) {
  const template = makeTemplate({ id: f().ids.id(), orgId: c.org.id });
  return makePass(f(), { orgId: c.org.id, template: template.resolved, mode, createdBy });
}

async function testTemplate(c: Ctx, createdBy: string = c.user.id) {
  const t = makeTemplate({ id: f().ids.id(), orgId: c.org.id });
  await persistTemplate(f(), t.resolved, { registry: t.registry });
  await run(h.env.DB, "UPDATE templates SET created_by = ?, origin = 'uploaded' WHERE id = ?", [
    createdBy,
    t.resolved.id,
  ]);
  return t.resolved;
}

describe('practice routes by kind', () => {
  it('refuses keep and discard in Live, and makes nothing for a read-only person', async () => {
    const c = await setup();
    const live = { ...c.test, 'x-passbook-mode': 'live' };
    for (const path of ['/keep', '/discard'])
      await expectProblem(
        await post(c, path, { lessonId: LESSON }, live),
        409,
        'PRACTICE_TEST_ONLY',
      );
    await expectProblem(
      await post(c, '/kit', { lessonId: LESSON, pieces: ['api-key'] }, live),
      409,
      'PRACTICE_TEST_ONLY',
    );
    await expectProblem(
      await post(c, '/kit', { lessonId: LESSON, pieces: ['api-key'] }),
      422,
      'PRACTICE_PIECE_UNKNOWN',
    );
    const keys = await h.env.DB.prepare('SELECT COUNT(*) AS n FROM api_keys WHERE org_id = ?')
      .bind(c.org.id)
      .first<{ n: number }>();
    expect(keys?.n).toBe(0);
  });
});

describe('practice imported-pass kind', () => {
  it('marks a pass an import made and discards it like a practice pass', async () => {
    const c = await setup();
    const pass = await testPass(c);
    expect((await mark(c, 'import-pass', pass.id)).status).toBe(200);
    expect(await discard(c)).toEqual({ discarded: 1, failed: [] });
    expect(await rows(c)).toBe(0);
  });
});

describe('practice pass kind', () => {
  it('marks, discards, and discards again as a no-op', async () => {
    const c = await setup();
    const pass = await testPass(c);
    expect((await mark(c, 'pass', pass.id)).status).toBe(200);
    expect(await discard(c)).toEqual({ discarded: 1, failed: [] });
    expect(await rows(c)).toBe(0);
    expect(await discard(c)).toEqual({ discarded: 0, failed: [] });
  });

  it("does not find a Live pass, a colleague's pass or one made before the lesson", async () => {
    const c = await setup();
    const colleague = await makeUser(f());
    for (const pass of [await testPass(c, 'live'), await testPass(c, 'test', colleague.id)])
      await expectProblem(await mark(c, 'pass', pass.id), 404, 'PRACTICE_NOT_FOUND');
    h.clock.set(h.clock.now() - 5000);
    const old = await testPass(c);
    h.clock.set(h.clock.now() + 5000);
    await expectProblem(await mark(c, 'pass', old.id), 409, 'PRACTICE_TOO_OLD');
  });

  it('keeps the row and reports a failure when the caller lost the capability', async () => {
    const c = await setup('read_only');
    const pass = await testPass(c);
    expect((await mark(c, 'pass', pass.id)).status).toBe(200);
    expect(await discard(c)).toEqual({
      discarded: 0,
      failed: [{ kind: 'pass', id: pass.id, reason: 'FAILED' }],
    });
    expect(await rows(c)).toBe(1);
  });
});

describe('practice template kind', () => {
  it('marks, deletes on discard, and discards again as a no-op', async () => {
    const c = await setup();
    const t = await testTemplate(c);
    expect((await mark(c, 'template', t.id)).status).toBe(200);
    expect(await discard(c)).toEqual({ discarded: 1, failed: [] });
    const row = await h.env.DB.prepare('SELECT status FROM templates WHERE id = ?')
      .bind(t.id)
      .first<{ status: string }>();
    expect(row).toBeNull();
    expect(await discard(c)).toEqual({ discarded: 0, failed: [] });
  });

  it('archives instead when a pass uses the template', async () => {
    const c = await setup();
    const t = await testTemplate(c);
    await makePass(f(), { orgId: c.org.id, template: t, mode: 'test', persist: false });
    expect((await mark(c, 'template', t.id)).status).toBe(200);
    expect(await discard(c)).toEqual({ discarded: 1, failed: [] });
    const row = await h.env.DB.prepare('SELECT status FROM templates WHERE id = ?')
      .bind(t.id)
      .first<{ status: string }>();
    expect(row?.status).toBe('archived');
  });

  it("does not find a colleague's template or one made before the lesson", async () => {
    const c = await setup();
    const colleague = await makeUser(f());
    const theirs = await testTemplate(c, colleague.id);
    await expectProblem(await mark(c, 'template', theirs.id), 404, 'PRACTICE_NOT_FOUND');
    h.clock.set(h.clock.now() - 5000);
    const old = await testTemplate(c);
    h.clock.set(h.clock.now() + 5000);
    await expectProblem(await mark(c, 'template', old.id), 409, 'PRACTICE_TOO_OLD');
  });

  it('refuses a template that has a Live pass, and never archives one that gains one', async () => {
    const c = await setup();
    const t = await testTemplate(c);
    await mark(c, 'template', t.id);
    await makePass(f(), { orgId: c.org.id, template: t, mode: 'live', persist: false });
    expect(await discard(c)).toEqual({
      discarded: 0,
      failed: [{ kind: 'template', id: t.id, reason: 'LIVE' }],
    });
    const row = await h.env.DB.prepare('SELECT status FROM templates WHERE id = ?')
      .bind(t.id)
      .first<{ status: string }>();
    expect(row?.status).toBe('active');
    expect(await rows(c)).toBe(1);
    const again = await testTemplate(c);
    await makePass(f(), { orgId: c.org.id, template: again, mode: 'live', persist: false });
    await expectProblem(await mark(c, 'template', again.id), 409, 'PRACTICE_LIVE');
  });

  it('keeps the row and reports a failure when the caller lost the capability', async () => {
    const c = await setup('read_only');
    const t = await testTemplate(c);
    expect((await mark(c, 'template', t.id)).status).toBe(200);
    expect(await discard(c)).toEqual({
      discarded: 0,
      failed: [{ kind: 'template', id: t.id, reason: 'FAILED' }],
    });
    expect(await rows(c)).toBe(1);
    const row = await h.env.DB.prepare('SELECT status FROM templates WHERE id = ?')
      .bind(t.id)
      .first<{ status: string }>();
    expect(row?.status).toBe('active');
  });
});
