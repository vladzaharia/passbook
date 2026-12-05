import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import {
  fakeAuth,
  fixtures,
  makeApiKey,
  makeEnv,
  makeUser,
} from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { seedNote } from './incident-test-fixtures.ts';

const fake = fakeAuth();
const app = createApp({ stores: fake.stores });
let base: AppEnv;
let f: ReturnType<typeof fixtures>;
beforeAll(async () => {
  base = await makeEnv();
  f = fixtures(base);
});
beforeEach(async () => {
  await run(env.DB, 'DELETE FROM status_incidents');
});

interface Item {
  id: string;
  title: string;
  withdrawnAt: number | null;
  updates: { postedBy: string | null; postedByLabel: string | null }[];
}
interface Page {
  items: Item[];
  nextCursor: string | null;
}
const get = (path: string, user = false) =>
  app.request(
    `/api/v1/status/incidents${path}`,
    { headers: user ? fake.user() : fake.admin() },
    base,
  );
const list = async (query = ''): Promise<Page> => {
  const res = await get(query);
  expect(res.status).toBe(200);
  return (await res.json()) as Page;
};
const ids = (p: Page) => p.items.map((i) => i.id);

const T = 1_700_000_000_000;
const seedMixed = async () => {
  await seedNote(env.DB, { id: 'a-open-old', startedAt: T, component: 'api', impact: 'outage' });
  await seedNote(env.DB, {
    id: 'b-closed',
    startedAt: T + 10,
    resolvedAt: T + 20,
    component: 'email',
  });
  await seedNote(env.DB, { id: 'c-open-new', startedAt: T + 30, impact: 'degraded' });
  await seedNote(env.DB, {
    id: 'd-withdrawn',
    startedAt: T + 40,
    withdrawnAt: T + 50,
    component: 'api',
  });
  await seedNote(env.DB, { id: 'e-closed-same', startedAt: T + 10, resolvedAt: T + 25 });
  await seedNote(env.DB, { id: 'f-open-orgs', startedAt: T + 5, audience: 'orgs' });
};

describe('incident list', () => {
  it('is for platform admins only', async () => {
    await expectProblem(await get('', true), 403, 'FORBIDDEN');
    await expectProblem(await get('/x', true), 403, 'FORBIDDEN');
  });

  it('pages open then newest with no gap and no repeat', async () => {
    await seedMixed();
    const all = await list('?limit=50');
    expect(ids(all)).toEqual([
      'c-open-new',
      'f-open-orgs',
      'a-open-old',
      'd-withdrawn',
      'e-closed-same',
      'b-closed',
    ]);
    expect(all.nextCursor).toBeNull();
    const seen: string[] = [];
    let cursor = '';
    for (let i = 0; i < 10; i++) {
      const page = await list(`?limit=2${cursor}`);
      seen.push(...ids(page));
      if (!page.nextCursor) break;
      cursor = `&cursor=${encodeURIComponent(page.nextCursor)}`;
    }
    expect(seen).toEqual(ids(all));
  });

  it('rejects a malformed cursor', async () => {
    await expectProblem(await get('?cursor=nope'), 422, 'INVALID_CURSOR');
  });

  it('filters by state, impact, component, audience and q', async () => {
    await seedMixed();
    expect(ids(await list('?state=open'))).toEqual(['c-open-new', 'f-open-orgs', 'a-open-old']);
    expect(ids(await list('?state=resolved'))).toEqual(['e-closed-same', 'b-closed']);
    expect(ids(await list('?state=withdrawn'))).toEqual(['d-withdrawn']);
    expect(ids(await list('?state=closed')).sort()).toEqual([
      'b-closed',
      'd-withdrawn',
      'e-closed-same',
    ]);
    expect(ids(await list('?impact=outage'))).toEqual(['a-open-old']);
    expect(ids(await list('?component=api'))).toEqual(['a-open-old', 'd-withdrawn']);
    expect(ids(await list('?component=all'))).toEqual([
      'c-open-new',
      'f-open-orgs',
      'e-closed-same',
    ]);
    expect(ids(await list('?audience=orgs'))).toEqual(['f-open-orgs']);
    expect(ids(await list('?q=CLOSED'))).toEqual(['e-closed-same', 'b-closed']);
    expect(ids(await list('?state=open&component=api'))).toEqual(['a-open-old']);
    expect(ids(await list('?state=resolved&q=same'))).toEqual(['e-closed-same']);
  });

  it('matches % and _ in q literally', async () => {
    await seedNote(env.DB, { id: 'p1', title: '100% down', startedAt: T });
    await seedNote(env.DB, { id: 'p2', title: 'a_b broken', startedAt: T + 1 });
    await seedNote(env.DB, { id: 'p3', title: 'axb broken', startedAt: T + 2 });
    await seedNote(env.DB, { id: 'p4', title: '100 down', startedAt: T + 3 });
    expect(ids(await list('?q=%25'))).toEqual(['p1']);
    expect(ids(await list('?q=a_b'))).toEqual(['p2']);
  });

  it('lists a withdrawn incident, marked', async () => {
    await seedNote(env.DB, { id: 'w', startedAt: T, withdrawnAt: T + 5 });
    const [item] = (await list()).items;
    expect(item).toMatchObject({ id: 'w', withdrawnAt: T + 5 });
  });

  it('never lists a reserved audience, in the list or by id', async () => {
    await seedNote(env.DB, { id: 'r', startedAt: T, audience: 'plans' });
    await seedNote(env.DB, { id: 'ok', startedAt: T + 1 });
    expect(ids(await list())).toEqual(['ok']);
    await expectProblem(await get('/r'), 404, 'INCIDENT_NOT_FOUND');
  });
});

describe('one incident', () => {
  it('returns it, or 404', async () => {
    await seedNote(env.DB, { id: 'one', startedAt: T });
    const res = await get('/one');
    expect(res.status).toBe(200);
    expect(((await res.json()) as Item).id).toBe('one');
    await expectProblem(await get('/missing'), 404, 'INCIDENT_NOT_FOUND');
  });

  it('labels authors like an audit row: user, API key, removed', async () => {
    const user = await makeUser(f);
    await run(env.DB, 'UPDATE users SET name = ? WHERE id = ?', ['Ada Admin', user.id]);
    const key = await makeApiKey(f, { name: 'Ops key', kind: 'platform' });
    await seedNote(env.DB, { id: 'n', startedAt: T });
    for (const [id, by, at] of [
      ['n-u2', user.id, T + 1],
      ['n-u3', key.id, T + 2],
      ['n-u4', 'gone-user', T + 3],
    ] as const)
      await run(
        env.DB,
        `INSERT INTO status_incident_updates (id, incident_id, status, impact, body, posted_at, posted_by)
         VALUES (?, 'n', 'investigating', 'notice', 'x', ?, ?)`,
        [id, at, by],
      );
    const note = (await (await get('/n')).json()) as Item;
    const byId = Object.fromEntries(note.updates.map((u) => [u.postedBy, u.postedByLabel]));
    expect(byId[user.id]).toBe('Ada Admin');
    expect(byId[key.id]).toBe('Ops key');
    expect(byId['gone-user']).toBeNull();
    const listed = (await list()).items[0];
    expect(listed?.updates.map((u) => u.postedByLabel)).toContain('Ada Admin');
  });
});
