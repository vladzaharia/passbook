import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { fixtures, makeApiKey, makeSession, makeUser } from '../../../../test/helpers/index.ts';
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
    await put(s.headers, 'passes', { status: 'offered', step: 0, version: 1 });
    const { items } = await list(s.headers);
    expect(items.map((t) => [t.tourId, t.status, t.step])).toEqual([
      ['console', 'done', 4],
      ['passes', 'offered', 0],
    ]);
  });

  it('counts status changes once, with the tour id and step and nothing personal', async () => {
    const s = await consoleUser();
    await put(s.headers, 'console', { status: 'offered', step: 0, version: 1 });
    await put(s.headers, 'console', state);
    await put(s.headers, 'console', { ...state, step: 2 });
    await put(s.headers, 'console', { status: 'done', step: 3, version: 1 });
    await put(s.headers, 'plan', { status: 'dismissed', step: 0, version: 1 });
    expect(points.map((p) => [p.blobs[0], p.blobs[4], p.doubles[0]])).toEqual([
      ['tour.started', 'console', 1],
      ['tour.finished', 'console', 3],
      ['tour.dismissed', 'plan', 0],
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
    const res = await h.call('/api/v1/me/tours', { headers: key.headers });
    expect(res.status).toBeGreaterThanOrEqual(401);
    expect(res.status).toBeLessThan(500);
    const w = await put(key.headers, 'console', state);
    expect(w.status).toBeGreaterThanOrEqual(401);
    expect(w.status).toBeLessThan(500);
  });

  it('refuses a holder who signed in by email link', async () => {
    const user = await makeUser(f());
    const s = await makeSession(f(), { userId: user.id, amr: 'magic_link' });
    expect((await h.call('/api/v1/me/tours', { headers: s.headers })).status).toBe(403);
    expect((await put(s.headers, 'console', state)).status).toBe(403);
  });
});
