import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import {
  fixtures,
  makeApiKey,
  makeOrg,
  makeSession,
  makeUser,
} from '../../../../test/helpers/index.ts';
import type { OrgRole } from '../../../shared/contracts/org-membership.ts';
import type { SessionAuth } from '../../platform/auth.ts';
import { run } from '../../platform/db.ts';
import { NotFoundError, ValidationError } from '../../platform/errors.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { harness, type TestHarness } from '../auth/test-support.ts';
import type { PracticeRegistry } from './registry.ts';
import { makeKit, markPractice } from './service.ts';
import { discardPractice } from './service-discard.ts';
import type { PracticeKind } from './types.ts';

// rehearsal-sample is held back in production; these tests run it, and only the quickstart marker stays on.
vi.mock('../../../shared/blocked-markers.ts', async (orig) => ({
  ...(await orig<typeof import('../../../shared/blocked-markers.ts')>()),
  blockedNow: (until?: string) => until === 'marker:workbench-lesson-host',
}));

const LESSON = 'rehearsal-sample';

let h: TestHarness;
const f = () => fixtures(h.env, h.clock);
beforeEach(async () => {
  h = await harness();
});
afterEach(() => h.restore());

async function grantOrgRole(userId: string, orgId: string, role: OrgRole) {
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

async function setup() {
  const org = await makeOrg(f());
  const user = await makeUser(f());
  await grantOrgRole(user.id, org.id, 'org_admin');
  const s = await makeSession(f(), { userId: user.id, roles: ['user', 'console'] });
  const test = { ...s.headers, 'x-passbook-mode': 'test' };
  const row = await h.env.DB.prepare('SELECT id_hash AS id FROM sessions WHERE user_id = ?')
    .bind(user.id)
    .first<{ id: string }>();
  return { org, user, sessionId: row?.id ?? '', live: s.headers, test };
}
type Ctx = Awaited<ReturnType<typeof setup>>;

const url = (path: string, orgId: string) => `/api/v1/practice${path}?orgId=${orgId}`;
const startLesson = (c: Ctx, body: object = {}) =>
  h.call(`/api/v1/me/tours/${LESSON}?orgId=${c.org.id}`, {
    method: 'PUT',
    headers: c.test,
    json: { status: 'started', step: 0, version: 1, chapter: 0, context: null, ...body },
  });
const post = (
  c: Ctx,
  path: string,
  json: object,
  headers: Record<string, string> = c.test,
  orgId = c.org.id,
) => h.call(url(path, orgId), { method: 'POST', headers, json });
const testKey = (c: Ctx, createdBy = c.user.id) =>
  makeApiKey(f(), { orgId: c.org.id, mode: 'test', createdBy });

describe('practice routes', () => {
  it('refuses Live', async () => {
    const c = await setup();
    await startLesson(c);
    await expectProblem(
      await post(c, '/items', { lessonId: LESSON, kind: 'api-key', id: 'x' }, c.live),
      409,
      'PRACTICE_TEST_ONLY',
    );
    await expectProblem(
      await h.call(url('', c.org.id), { headers: c.live }),
      409,
      'PRACTICE_TEST_ONLY',
    );
  });

  it('never serves another org', async () => {
    const c = await setup();
    const other = await makeOrg(f());
    const res = await h.call(url('', other.id), { headers: c.test });
    expect(res.status).toBe(403);
    expect((await post(c, '/keep', { lessonId: LESSON }, c.test, other.id)).status).toBe(403);
  });

  it("does not find another org's entity through my own org", async () => {
    const c = await setup();
    await startLesson(c);
    h.clock.set(h.clock.now() + 1000);
    const other = await makeOrg(f());
    const theirs = await makeApiKey(f(), { orgId: other.id, mode: 'test', createdBy: c.user.id });
    await expectProblem(
      await post(c, '/items', { lessonId: LESSON, kind: 'api-key', id: theirs.id }),
      404,
      'PRACTICE_NOT_FOUND',
    );
  });

  it("does not find a colleague's item, however new", async () => {
    const c = await setup();
    await startLesson(c);
    h.clock.set(h.clock.now() + 1000);
    const colleague = await makeUser(f());
    const key = await testKey(c, colleague.id);
    await expectProblem(
      await post(c, '/items', { lessonId: LESSON, kind: 'api-key', id: key.id }),
      404,
      'PRACTICE_NOT_FOUND',
    );
  });

  it('says so when the lesson row has no start time', async () => {
    const c = await setup();
    await startLesson(c);
    await h.env.DB.prepare('UPDATE user_tours SET started_at = NULL WHERE user_id = ?')
      .bind(c.user.id)
      .run();
    const key = await testKey(c);
    await expectProblem(
      await post(c, '/items', { lessonId: LESSON, kind: 'api-key', id: key.id }),
      409,
      'PRACTICE_LESSON_NOT_STAMPED',
    );
  });

  it('refuses to mark before the lesson started, and what was made before it', async () => {
    const c = await setup();
    const old = await testKey(c);
    const body = { lessonId: LESSON, kind: 'api-key', id: old.id };
    await expectProblem(await post(c, '/items', body), 404, 'PRACTICE_NOT_FOUND');
    h.clock.set(h.clock.now() + 1000);
    await startLesson(c);
    await expectProblem(await post(c, '/items', body), 409, 'PRACTICE_TOO_OLD');
  });

  it('refuses what an earlier run made once the lesson starts fresh again', async () => {
    const c = await setup();
    await startLesson(c);
    h.clock.set(h.clock.now() + 1000);
    const earlier = await testKey(c);
    h.clock.set(h.clock.now() + 1000);
    await startLesson(c, { restart: true });
    await expectProblem(
      await post(c, '/items', { lessonId: LESSON, kind: 'api-key', id: earlier.id }),
      409,
      'PRACTICE_TOO_OLD',
    );
  });

  it('still marks a step-0 item after a resume at the first step', async () => {
    const c = await setup();
    await startLesson(c, { restart: true });
    h.clock.set(h.clock.now() + 1000);
    const key = await testKey(c);
    h.clock.set(h.clock.now() + 1000);
    await startLesson(c);
    const res = await post(c, '/items', { lessonId: LESSON, kind: 'api-key', id: key.id });
    expect(res.status).toBe(200);
  });

  it('marks, lists, and discards what the lesson made; discarding again is a no-op', async () => {
    const c = await setup();
    await startLesson(c);
    h.clock.set(h.clock.now() + 1000);
    const key = await testKey(c);
    const body = { lessonId: LESSON, kind: 'api-key', id: key.id };
    const first = await post(c, '/items', body);
    expect(first.status).toBe(200);
    expect((await post(c, '/items', body)).status).toBe(200);
    const listed = (await (await h.call(url('', c.org.id), { headers: c.test })).json()) as {
      items: { id: string }[];
    };
    expect(listed.items.map((i) => i.id)).toEqual([key.id]);
    const gone = await post(c, '/discard', { lessonId: LESSON });
    expect(await gone.json()).toEqual({ discarded: 1, failed: [] });
    const row = await h.env.DB.prepare('SELECT revoked_at FROM api_keys WHERE id = ?')
      .bind(key.id)
      .first<{ revoked_at: number | null }>();
    expect(row?.revoked_at).not.toBeNull();
    expect(await (await post(c, '/discard', { lessonId: LESSON })).json()).toEqual({
      discarded: 0,
      failed: [],
    });
  });

  it('lists the lesson start time, null without a lesson or a start', async () => {
    const c = await setup();
    const list = async (q: string) =>
      (await (await h.call(`${url('', c.org.id)}${q}`, { headers: c.test })).json()) as {
        startedAt: number | null;
      };
    expect((await list(`&lessonId=${LESSON}`)).startedAt).toBeNull();
    await startLesson(c);
    expect((await list(`&lessonId=${LESSON}`)).startedAt).toBe(h.clock.now());
    expect((await list('')).startedAt).toBeNull();
  });

  it('keeps the entity and forgets the row', async () => {
    const c = await setup();
    await startLesson(c);
    h.clock.set(h.clock.now() + 1000);
    const key = await testKey(c);
    await post(c, '/items', { lessonId: LESSON, kind: 'api-key', id: key.id });
    expect(await (await post(c, '/keep', { lessonId: LESSON })).json()).toEqual({ kept: 1 });
    expect(await (await post(c, '/discard', { lessonId: LESSON })).json()).toEqual({
      discarded: 0,
      failed: [],
    });
    const row = await h.env.DB.prepare('SELECT revoked_at FROM api_keys WHERE id = ?')
      .bind(key.id)
      .first<{ revoked_at: number | null }>();
    expect(row?.revoked_at).toBeNull();
  });

  it('refuses a lesson that is held back', async () => {
    const c = await setup();
    await expectProblem(
      await post(c, '/kit', { lessonId: 'quickstart', pieces: ['cone:a'] }),
      404,
      'PRACTICE_NOT_FOUND',
    );
    await expectProblem(
      await post(c, '/items', { lessonId: 'quickstart', kind: 'api-key', id: 'x' }),
      404,
      'PRACTICE_NOT_FOUND',
    );
  });

  it('refuses an unknown lesson and an unknown piece', async () => {
    const c = await setup();
    await expectProblem(
      await post(c, '/keep', { lessonId: 'no-such-lesson' }),
      404,
      'PRACTICE_NOT_FOUND',
    );
    await expectProblem(
      await post(c, '/kit', { lessonId: LESSON, pieces: ['nothing'] }),
      422,
      'PRACTICE_PIECE_UNKNOWN',
    );
  });
});

describe('practice service', () => {
  async function scope() {
    const c = await setup();
    await startLesson(c);
    h.clock.set(h.clock.now() + 1000);
    const ctx = createServiceContext(h.env, { clock: h.clock });
    const auth = {
      kind: 'session',
      userId: c.user.id,
      sessionId: c.sessionId,
      roles: ['user', 'console'],
      csrfSecret: 'x',
      amr: 'oidc',
      mode: 'test',
    } as SessionAuth;
    return { c, ctx, auth };
  }
  const made = new Map<string, number>();
  const kind = (discard: PracticeKind['discard']): PracticeKind => ({
    label: 'Fake',
    verify: async (s, id) => {
      const at = made.get(id);
      if (at === undefined) throw new NotFoundError('gone');
      return { createdAt: at, createdBy: s.auth.userId };
    },
    discard,
  });
  const registryOf = (fake: PracticeKind, built?: string[]): PracticeRegistry => ({
    kinds: { fake: async () => ({ practiceKind: fake }) },
    kit: {
      cone: async () => ({
        kitBuilder: {
          build: async (s, piece) => {
            const id = s.ctx.ids.id();
            made.set(id, s.ctx.clock.now());
            built?.push(piece);
            return { kind: 'fake', id };
          },
        },
      }),
    },
  });

  beforeEach(() => made.clear());

  it('keeps the row of an item that fails and reports it, so a retry finishes it', async () => {
    const { c, ctx, auth } = await scope();
    let fail = true;
    const reg = registryOf(
      kind(async (_s, id) => {
        if (id === 'bad' && fail) throw new ValidationError('in use', [], 'SOME_CODE');
        made.delete(id);
      }),
    );
    made.set('good', h.clock.now());
    made.set('bad', h.clock.now());
    for (const id of ['good', 'bad'])
      await markPractice(ctx, auth, c.org.id, { lessonId: LESSON, kind: 'fake', id }, reg);
    const first = await discardPractice(ctx, auth, c.org.id, LESSON, reg);
    expect(first.discarded).toBe(1);
    expect(first.failed).toEqual([{ kind: 'fake', id: 'bad', reason: 'FAILED' }]);
    fail = false;
    expect(await discardPractice(ctx, auth, c.org.id, LESSON, reg)).toEqual({
      discarded: 1,
      failed: [],
    });
  });

  it('counts only a kit call that builds something against the limit', async () => {
    const { c, ctx, auth } = await scope();
    const built: string[] = [];
    const reg = registryOf(
      kind(async () => {}),
      built,
    );
    await makeKit(ctx, auth, c.org.id, LESSON, ['cone:a'], reg);
    for (let i = 0; i < 30; i += 1) await makeKit(ctx, auth, c.org.id, LESSON, ['cone:a'], reg);
    expect(built).toEqual(['cone:a']);
  });

  it('makes a kit piece once, and again only after its entity is gone', async () => {
    const { c, ctx, auth } = await scope();
    const built: string[] = [];
    const reg = registryOf(
      kind(async () => {}),
      built,
    );
    const one = await makeKit(ctx, auth, c.org.id, LESSON, ['cone:a'], reg);
    const two = await makeKit(ctx, auth, c.org.id, LESSON, ['cone:a'], reg);
    expect(two).toEqual(one);
    expect(built).toEqual(['cone:a']);
    made.clear();
    const three = await makeKit(ctx, auth, c.org.id, LESSON, ['cone:a'], reg);
    expect(built).toEqual(['cone:a', 'cone:a']);
    expect(three.pieces['cone:a']?.id).not.toBe(one.pieces['cone:a']?.id);
  });
});
