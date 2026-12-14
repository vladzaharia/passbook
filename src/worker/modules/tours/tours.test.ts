import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import {
  fixtures,
  makeApiKey,
  makeOrg,
  makeScanner,
  makeSession,
  makeUser,
} from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { harness, type TestHarness } from '../auth/test-support.ts';

let h: TestHarness;
const points: { blobs: string[]; doubles: number[] }[] = [];
beforeEach(async () => {
  h = await harness();
  points.length = 0;
  (h.env as { EVENTS: unknown }).EVENTS = {
    writeDataPoint: (p: (typeof points)[number]) => points.push(p),
  };
});
afterEach(() => h.restore());

const f = () => fixtures(h.env, h.clock);
const consoleUser = async () => {
  const user = await makeUser(f());
  return makeSession(f(), { userId: user.id, roles: ['user', 'console'] });
};
const put = (headers: Record<string, string>, id: string, body: object) =>
  h.call(`/api/v1/me/tours/${id}`, { method: 'PUT', headers, json: body });
const list = async (headers: Record<string, string>) =>
  (await (await h.call('/api/v1/me/tours', { headers })).json()) as {
    items: { tourId: string; status: string; step: number }[];
  };
const state = { status: 'started', step: 1, version: 1 };

describe('my tours', () => {
  it('lists nothing before any progress', async () => {
    const s = await consoleUser();
    expect(await list(s.headers)).toEqual({ items: [] });
  });

  it('records progress and lists it, replacing the row for the same tour', async () => {
    const s = await consoleUser();
    const res = await put(s.headers, 'console', state);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ tourId: 'console', status: 'started', step: 1 });
    await put(s.headers, 'console', { status: 'done', step: 4, version: 2 });
    const { items } = await list(s.headers);
    expect(items.map((t) => [t.tourId, t.status, t.step])).toEqual([['console', 'done', 4]]);
  });

  it('never lets an offer replace another status', async () => {
    const s = await consoleUser();
    await put(s.headers, 'console', { status: 'done', step: 4, version: 1 });
    await put(s.headers, 'console', { status: 'offered', step: 0, version: 1 });
    expect((await list(s.headers)).items[0]).toMatchObject({ status: 'done', step: 4 });
  });

  it('counts status changes once, with the tour id and step and nothing personal', async () => {
    const s = await consoleUser();
    await put(s.headers, 'console', { status: 'offered', step: 0, version: 1 });
    await put(s.headers, 'console', state);
    await put(s.headers, 'console', { ...state, step: 2 });
    await put(s.headers, 'console', { status: 'done', step: 3, version: 1 });
    await put(s.headers, 'console', { status: 'dismissed', step: 0, version: 1 });
    expect(points.map((p) => [p.blobs[0], p.blobs[4], p.doubles[0]])).toEqual([
      ['tour.started', 'console', 1],
      ['tour.finished', 'console', 3],
      ['tour.dismissed', 'console', 0],
    ]);
    expect(JSON.stringify(points)).not.toContain(s.userId);
  });

  it('rejects an unknown tour id with a stable code', async () => {
    const s = await consoleUser();
    await expectProblem(await put(s.headers, 'nope', state), 404, 'TOUR_NOT_FOUND');
  });

  it('rejects a bad status', async () => {
    const s = await consoleUser();
    expect((await put(s.headers, 'console', { ...state, status: 'paused' })).status).toBe(422);
  });

  it('shows a person only their own rows', async () => {
    const a = await consoleUser();
    const b = await consoleUser();
    await put(a.headers, 'console', state);
    expect(await list(b.headers)).toEqual({ items: [] });
    await put(b.headers, 'console', { status: 'dismissed', step: 0, version: 1 });
    expect((await list(a.headers)).items[0]?.status).toBe('started');
  });

  it('refuses an API key', async () => {
    const key = await makeApiKey(f(), { scopes: ['passes:read'] });
    expect((await h.call('/api/v1/me/tours', { headers: key.headers })).status).toBe(401);
    expect((await put(key.headers, 'console', state)).status).toBe(401);
  });

  it('refuses a request with no credentials', async () => {
    expect((await h.call('/api/v1/me/tours')).status).toBe(401);
    expect((await put({}, 'console', state)).status).toBe(401);
  });

  it('refuses a Workbench token', async () => {
    const headers = { authorization: 'Bearer pbtry_nottherealthing' };
    expect((await h.call('/api/v1/me/tours', { headers })).status).toBe(401);
    expect((await put(headers, 'console', state)).status).toBe(401);
  });

  it('refuses a cookie write without the CSRF token', async () => {
    const s = await consoleUser();
    const { 'x-csrf-token': _csrf, ...headers } = s.headers;
    expect((await put(headers, 'console', state)).status).toBe(403);
    expect(await list(s.headers)).toEqual({ items: [] });
  });

  it('bounds step and version', async () => {
    const s = await consoleUser();
    for (const body of [
      { ...state, step: 121 },
      { ...state, version: 0 },
      { ...state, version: 10_001 },
    ])
      expect((await put(s.headers, 'console', body)).status).toBe(422);
  });

  it('keeps a newer version when an older client writes', async () => {
    const s = await consoleUser();
    await put(s.headers, 'console', { status: 'done', step: 4, version: 3 });
    const res = await put(s.headers, 'console', { status: 'started', step: 1, version: 2 });
    expect(await res.json()).toMatchObject({ status: 'done', step: 4, version: 3 });
    expect((await list(s.headers)).items.map((t) => [t.status, t.step])).toEqual([['done', 4]]);
    expect(points.map((p) => p.blobs[0])).toEqual(['tour.finished']);
  });

  it('refuses a holder who signed in by email link', async () => {
    const user = await makeUser(f());
    const s = await makeSession(f(), { userId: user.id, amr: 'magic_link' });
    expect((await h.call('/api/v1/me/tours', { headers: s.headers })).status).toBe(403);
    expect((await put(s.headers, 'console', state)).status).toBe(403);
  });
});

async function grantMember(userId: string, orgId: string) {
  const fx = f();
  const invitationId = fx.ids.id();
  const now = h.clock.now();
  await run(
    h.env.DB,
    `INSERT INTO org_invitations
      (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
     SELECT ?, ?, primary_email, ?, ?, ?, ?, ? FROM users WHERE id = ?`,
    [invitationId, orgId, '["org_admin"]', fx.ids.token(), now, now + 3600_000, now, userId],
  );
  await run(
    h.env.DB,
    `INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [fx.ids.id(), orgId, userId, invitationId, '["org_admin"]', now],
  );
}

describe('lessons', () => {
  const lesson = (headers: Record<string, string>, orgId: string, body: object) =>
    h.call(`/api/v1/me/tours/rehearsal-sample?orgId=${orgId}`, {
      method: 'PUT',
      headers,
      json: body,
    });
  const base = { status: 'started', step: 0, version: 1, chapter: 0, context: null };

  it('refuses a context id that is not in the org', async () => {
    const s = await consoleUser();
    const org = await makeOrg(f());
    await grantMember(s.userId, org.id);
    const res = await lesson(s.headers, org.id, {
      ...base,
      context: { passId: '0191a000-0000-7000-8000-000000000001' },
    });
    await expectProblem(res, 404, 'LESSON_CONTEXT_NOT_FOUND');
  });

  it('takes a Test device in the context and refuses a live one', async () => {
    const s = await consoleUser();
    const org = await makeOrg(f());
    await grantMember(s.userId, org.id);
    const test = await makeScanner(f(), { orgId: org.id, mode: 'test' });
    const live = await makeScanner(f(), { orgId: org.id, mode: 'live' });
    const ok = await lesson(s.headers, org.id, { ...base, context: { deviceId: test.id } });
    expect(ok.status).toBe(200);
    const res = await lesson(s.headers, org.id, { ...base, context: { deviceId: live.id } });
    await expectProblem(res, 404, 'LESSON_CONTEXT_NOT_FOUND');
  });

  it('takes a Test Lobby device, and refuses an id from another table as the device', async () => {
    const s = await consoleUser();
    const org = await makeOrg(f());
    await grantMember(s.userId, org.id);
    const lobby = await makeScanner(f(), { orgId: org.id, mode: 'test', deviceRole: 'kiosk' });
    expect(
      (await lesson(s.headers, org.id, { ...base, context: { deviceId: lobby.id } })).status,
    ).toBe(200);
    const res = await lesson(s.headers, org.id, { ...base, context: { deviceId: org.id } });
    await expectProblem(res, 404, 'LESSON_CONTEXT_NOT_FOUND');
  });

  it('never lets an offer replace progress, and resumes after a version bump', async () => {
    const s = await consoleUser();
    const org = await makeOrg(f());
    await grantMember(s.userId, org.id);
    await lesson(s.headers, org.id, { ...base, step: 2, chapter: 1 });
    await lesson(s.headers, org.id, { ...base, status: 'offered', step: 0 });
    expect((await list(s.headers)).items[0]).toMatchObject({ status: 'started', step: 2 });
    await lesson(s.headers, org.id, { ...base, version: 2, step: 0, chapter: 0 });
    expect((await list(s.headers)).items[0]).toMatchObject({ status: 'started', step: 0 });
  });

  it('moves startedAt only on an explicit restart, keeps it on a resume, and hides it when not running', async () => {
    const s = await consoleUser();
    const org = await makeOrg(f());
    await grantMember(s.userId, org.id);
    const read = async () =>
      (await list(s.headers)).items[0] as unknown as { startedAt: number | null };
    const first = h.clock.now();
    await lesson(s.headers, org.id, base);
    expect((await read()).startedAt).toBe(first);
    h.clock.set(first + 1000);
    await lesson(s.headers, org.id, { ...base, step: 3, chapter: 1 });
    expect((await read()).startedAt).toBe(first);
    h.clock.set(first + 2000);
    await lesson(s.headers, org.id, base);
    expect((await read()).startedAt).toBe(first);
    h.clock.set(first + 3000);
    await lesson(s.headers, org.id, { ...base, step: 4, chapter: 1, restart: true });
    expect((await read()).startedAt).toBe(first + 3000);
    h.clock.set(first + 4000);
    await lesson(s.headers, org.id, {
      ...base,
      status: 'done',
      step: 5,
      chapter: 2,
      restart: true,
    });
    expect((await read()).startedAt).toBeNull();
    await lesson(s.headers, org.id, base);
    expect((await read()).startedAt).toBe(first + 4000);
  });
});
