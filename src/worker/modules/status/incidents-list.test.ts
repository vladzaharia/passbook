import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import {
  fakeAuth,
  fixtures,
  makeApiKey,
  makeEnv,
  makeOrg,
  makeUser,
} from '../../../../test/helpers/index.ts';
import { personalOrgLabel } from '../../../shared/copy/personal-org.ts';
import { createApp } from '../../app.ts';
import { systemClock } from '../../platform/clock.ts';
import { run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { seedNote } from './incident-test-fixtures.ts';

const fake = fakeAuth();
const app = createApp({ stores: fake.stores });
let base: AppEnv;
let f: ReturnType<typeof fixtures>;
beforeAll(async () => {
  base = await makeEnv();
  fake.bindSessions(env.DB, systemClock);
  fake.bindApiKeys(base, systemClock);
  f = fixtures(base);
});
beforeEach(async () => {
  await run(env.DB, 'DELETE FROM status_incidents');
});

interface Item {
  id: string;
  title: string;
  withdrawnAt: number | null;
  resolvedAt: number | null;
  orgs: { id: string; name: string }[];
  updates: { postedBy: string | null; postedByLabel: string | null }[];
}
interface Page {
  items: Item[];
  nextCursor: string | null;
}
const get = (path: string, user: boolean | Record<string, string> = false) =>
  app.request(
    `/api/v1/status/incidents${path}`,
    { headers: typeof user === 'object' ? user : user ? fake.user() : fake.admin() },
    base,
  );
const resolve = (id: string, at: number) =>
  run(
    env.DB,
    `INSERT INTO status_incident_updates (id, incident_id, status, impact, body, posted_at)
     VALUES (?, ?, 'resolved', 'notice', 'Resolved.', ?)`,
    [`${id}-res`, id, at],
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

  it('takes a platform key holding platform:read or platform:status, and no other caller', async () => {
    await seedNote(env.DB, { id: 'k', startedAt: T });
    const org = await makeOrg(f);
    const callers = [
      [fake.apiKey({ orgId: org.id }), 403],
      [fake.platformKey({ scopes: ['platform:audit'] }), 403],
      [fake.platformKey(), 200],
      [fake.platformKey({ scopes: ['platform:status'] }), 200],
    ] as const;
    for (const path of ['', '/k'])
      for (const [headers, status] of callers)
        expect((await get(path, headers)).status).toBe(status);
  });

  it('shows a personal organization to a key by its label, and to a signed-in admin by name', async () => {
    const owner = await makeUser(f);
    await run(env.DB, 'UPDATE users SET name = ? WHERE id = ?', ['Pat Owner', owner.id]);
    const personal = await makeOrg(f, { name: 'pat-secret', personalUserId: owner.id });
    await seedNote(env.DB, { id: 'pn', startedAt: T, audience: 'orgs', orgIds: [personal.id] });
    const key = fake.platformKey({ scopes: ['platform:status'] });
    const names = async (path: string, headers: Record<string, string>) => {
      const body = await (await get(path, headers)).json();
      const item = (path === '' ? (body as Page).items[0] : body) as Item;
      return item.orgs.map((o) => o.name);
    };
    for (const path of ['', '/pn']) {
      expect(await names(path, key)).toEqual([personalOrgLabel('Pat Owner')]);
      expect(await names(path, fake.admin())).toEqual(['pat-secret']);
    }
  });

  it('shows a personal organization by label in a write route to a key, and by name to a signed-in admin', async () => {
    const owner = await makeUser(f);
    await run(env.DB, 'UPDATE users SET name = ? WHERE id = ?', ['Pat Owner', owner.id]);
    const personal = await makeOrg(f, { name: 'pat-secret', personalUserId: owner.id });
    await seedNote(env.DB, { id: 'wn', startedAt: T, audience: 'orgs', orgIds: [personal.id] });
    const key = fake.platformKey({ scopes: ['platform:status'] });
    const post = async (path: string, headers: Record<string, string>, body: object) => {
      const res = await app.request(
        `/api/v1/status/incidents${path}`,
        {
          method: 'POST',
          headers: { ...headers, 'content-type': 'application/json' },
          body: JSON.stringify(body),
        },
        base,
      );
      expect(res.status).toBe(201);
      return ((await res.json()) as Item).orgs.map((o) => o.name);
    };
    const update = { status: 'monitoring', body: 'Watching.' };
    expect(await post('/wn/updates', key, update)).toEqual([personalOrgLabel('Pat Owner')]);
    expect(await post('/wn/updates', fake.admin(), update)).toEqual(['pat-secret']);
    const open = {
      title: 'Doors',
      note: 'Looking.',
      impact: 'notice',
      audience: { kind: 'orgs', orgIds: [personal.id] },
    };
    expect(await post('', key, open)).toEqual([personalOrgLabel('Pat Owner')]);
    expect(await post('', fake.admin(), open)).toEqual(['pat-secret']);
  });

  it('falls back to the generic personal label, never the name, when the owner has no safe name', async () => {
    const owner = await makeUser(f);
    await run(env.DB, 'UPDATE users SET name = ? WHERE id = ?', ['pat@example.com', owner.id]);
    const personal = await makeOrg(f, { name: 'pat-secret', personalUserId: owner.id });
    await seedNote(env.DB, { id: 'gn', startedAt: T, audience: 'orgs', orgIds: [personal.id] });
    const key = fake.platformKey({ scopes: ['platform:status'] });
    const item = (await (await get('/gn', key)).json()) as Item;
    expect(item.orgs.map((o) => o.name)).toEqual([personalOrgLabel(null)]);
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

  it('shows a row that closes between pages again in the closed band, and nowhere else', async () => {
    await seedNote(env.DB, { id: 'o1', startedAt: T });
    await seedNote(env.DB, { id: 'o2', startedAt: T + 1 });
    await seedNote(env.DB, { id: 'c1', startedAt: T + 2, resolvedAt: T + 3 });
    await seedNote(env.DB, { id: 'c2', startedAt: T + 3, resolvedAt: T + 4 });
    const first = await list('?limit=2');
    expect(ids(first)).toEqual(['o2', 'o1']);
    await resolve('o2', T + 100);
    const cursor = `&cursor=${encodeURIComponent(first.nextCursor as string)}`;
    const second = await list(`?limit=2${cursor}`);
    expect(ids(second)).toEqual(['c2', 'c1']);
    const third = await list(`?limit=2&cursor=${encodeURIComponent(second.nextCursor as string)}`);
    expect(third.items.map((i) => [i.id, i.resolvedAt])).toEqual([['o2', T + 100]]);
    expect(third.nextCursor).toBeNull();
  });

  it('pages the closed band without a repeat as incidents close', async () => {
    for (const [i, id] of ['c1', 'c2', 'c3', 'c4'].entries())
      await seedNote(env.DB, { id, startedAt: T + i, resolvedAt: T + 10 + i });
    await seedNote(env.DB, { id: 'live', startedAt: T + 20 });
    const first = await list('?state=closed&limit=2');
    await resolve('live', T + 50);
    const rest = await list(
      `?state=closed&limit=10&cursor=${encodeURIComponent(first.nextCursor as string)}`,
    );
    const seen = [...ids(first), ...ids(rest)];
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen).toEqual(['c4', 'c3', 'c2', 'c1']);
  });

  it('treats an empty q as absent', async () => {
    await seedNote(env.DB, { id: 'x', startedAt: T });
    expect(ids(await list('?q='))).toEqual(['x']);
  });

  it('attaches targets to their own incident on a later page', async () => {
    const [a, b] = [
      await makeOrg(f, { name: 'Zeta Org' }),
      await makeOrg(f, { name: 'Alpha Org' }),
    ];
    await seedNote(env.DB, { id: 'n1', startedAt: T + 4 });
    await seedNote(env.DB, { id: 'n2', startedAt: T + 3 });
    await seedNote(env.DB, { id: 'tg', startedAt: T + 2, audience: 'orgs', orgIds: [a.id, b.id] });
    await seedNote(env.DB, { id: 'al', startedAt: T + 1 });
    const first = await list('?limit=2');
    const second = await list(`?limit=2&cursor=${encodeURIComponent(first.nextCursor as string)}`);
    expect(ids(second)).toEqual(['tg', 'al']);
    expect(second.items[0]?.orgs.map((o) => o.name)).toEqual(['Alpha Org', 'Zeta Org']);
    expect(second.items[1]?.orgs).toEqual([]);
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

  it('gives no label for a name that looks like an address', async () => {
    const user = await makeUser(f);
    await run(env.DB, 'UPDATE users SET name = ? WHERE id = ?', ['a@b.co', user.id]);
    await seedNote(env.DB, { id: 'r', startedAt: T });
    await run(env.DB, 'UPDATE status_incident_updates SET posted_by = ? WHERE incident_id = ?', [
      user.id,
      'r',
    ]);
    const note = (await (await get('/r')).json()) as Item;
    expect(note.updates.map((u) => [u.postedBy, u.postedByLabel])).toEqual([[user.id, null]]);
  });
});
