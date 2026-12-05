import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app.ts';
import { run } from '../../platform/db.ts';
import { setupTenantTestAuth, type TenantTestAuth } from '../passes/tenant-test-fixtures.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';
import { seedNote } from './incident-test-fixtures.ts';

const BASE = 'https://wallet.test/api/v1';
const T0 = Date.UTC(2026, 10, 30, 12);

let rk: RetentionKit;
let auth: TenantTestAuth;
let app: ReturnType<typeof createApp>;
let orgA: string;
let orgB: string;
beforeAll(async () => {
  rk = await retentionKit();
  rk.kit.clock.set(T0);
  orgA = (await rk.org()).orgId;
  orgB = (await rk.org()).orgId;
  auth = await setupTenantTestAuth(rk.kit, [orgA]);
  app = createApp({ stores: auth.stores, clock: rk.kit.clock });
  await seedNote(rk.kit.env.DB, { id: 'pub', title: 'Platform', startedAt: T0 - 1000 });
  await seedNote(rk.kit.env.DB, {
    id: 'a-only',
    title: 'Only A',
    audience: 'orgs',
    orgIds: [orgA],
    startedAt: T0 - 2000,
  });
  await seedNote(rk.kit.env.DB, {
    id: 'b-only',
    title: 'For B',
    body: 'secret-b-body',
    audience: 'orgs',
    orgIds: [orgB],
    startedAt: T0 - 3000,
  });
  await seedNote(rk.kit.env.DB, {
    id: 'gone',
    title: 'Withdrawn',
    startedAt: T0 - 4000,
    withdrawnAt: T0 - 100,
  });
  await seedNote(rk.kit.env.DB, {
    id: 'both',
    title: 'Shared',
    audience: 'orgs',
    orgIds: [orgA, orgB],
    startedAt: T0 - 5000,
  });
}, 30_000);

const call = (path: string, headers: Record<string, string>, init: RequestInit = {}) =>
  app.request(
    `${BASE}${path}`,
    { ...init, headers: { ...headers, ...(init.headers ?? {}) } },
    rk.kit.env,
  );
const key = (org: string, scopes = ['org:read']) =>
  auth.apiKey({ orgId: org, scopes: scopes as never });
const list = async (org: string, headers: Record<string, string>) => {
  const res = await call(`/orgs/${org}/notices`, headers);
  expect(res.status).toBe(200);
  return {
    res,
    items: (
      (await res.json()) as {
        items: { id: string; audience: string; dismissed: boolean; dismissible: boolean }[];
      }
    ).items,
  };
};

describe('GET /orgs/{id}/notices', () => {
  it('returns platform-wide notes and notes aimed at the org, never withdrawn ones', async () => {
    const { items, res } = await list(orgA, await key(orgA));
    expect(items.map((i) => i.id).sort()).toEqual(['a-only', 'both', 'pub']);
    expect(Object.fromEntries(items.map((i) => [i.id, i.audience]))).toEqual({
      pub: 'platform',
      'a-only': 'org',
      both: 'org',
    });
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('never shows another org its targeted notes, nor any target list', async () => {
    const headers = await key(orgB);
    const res = await call(`/orgs/${orgB}/notices`, headers);
    const text = await res.text();
    expect(res.status).toBe(200);
    const ids = (JSON.parse(text) as { items: { id: string }[] }).items.map((i) => i.id).sort();
    expect(ids).toEqual(['b-only', 'both', 'pub']);
    expect(text).not.toContain('Only A');
    expect(text).not.toContain(orgA);
    expect(text).not.toContain('orgs"');
    expect(text).not.toContain('orgIds');
    const a = await (await call(`/orgs/${orgA}/notices`, await key(orgA))).text();
    expect(a).not.toContain('secret-b-body');
    expect(a).not.toContain(orgB);
  });

  it('answers 404 for another org through a key or a session, as for an unknown one', async () => {
    for (const headers of [await key(orgA), auth.user()]) {
      const other = await call(`/orgs/${orgB}/notices`, headers);
      const unknown = await call('/orgs/nope/notices', headers);
      expect(other.status).toBe(404);
      expect(unknown.status).toBe(404);
      expect(((await other.json()) as { code: string }).code).toBe('ORG_NOT_FOUND');
    }
  });

  it('refuses a key without org:read', async () => {
    expect((await call(`/orgs/${orgA}/notices`, await key(orgA, ['passes:read']))).status).toBe(
      403,
    );
  });
});

describe('PUT /orgs/{id}/notices/{noticeId}/dismissal', () => {
  const dismiss = (org: string, id: string, updateId: string, headers = auth.admin()) =>
    call(`/orgs/${org}/notices/${id}/dismissal`, headers, {
      method: 'PUT',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ updateId }),
    });
  const code = async (res: Response) => ((await res.json()) as { code: string }).code;

  it('hides a note for the person until it has a new update; an edit does not bring it back', async () => {
    expect((await dismiss(orgA, 'pub', 'pub-u1')).status).toBe(204);
    expect((await list(orgA, auth.admin())).items.find((i) => i.id === 'pub')?.dismissed).toBe(
      true,
    );
    // Another person, and a key, still see it open.
    expect((await list(orgA, await key(orgA))).items.find((i) => i.id === 'pub')?.dismissed).toBe(
      false,
    );
    await run(
      rk.kit.env.DB,
      'UPDATE status_incident_updates SET body = ?, edited_at = ? WHERE id = ?',
      ['typo fixed', T0, 'pub-u1'],
    );
    expect((await list(orgA, auth.admin())).items.find((i) => i.id === 'pub')?.dismissed).toBe(
      true,
    );
    await run(
      rk.kit.env.DB,
      `INSERT INTO status_incident_updates (id, incident_id, status, impact, body, posted_at)
       VALUES ('pub-u2', 'pub', 'identified', 'notice', 'More', ?)`,
      [T0 + 10],
    );
    expect((await list(orgA, auth.admin())).items.find((i) => i.id === 'pub')?.dismissed).toBe(
      false,
    );
    const stale = await dismiss(orgA, 'pub', 'pub-u1');
    expect(stale.status).toBe(409);
    expect(await code(stale)).toBe('NOTICE_CHANGED');
    expect((await dismiss(orgA, 'pub', 'pub-u2')).status).toBe(204);
  });

  it('refuses to dismiss an open outage, and allows it once resolved', async () => {
    await seedNote(rk.kit.env.DB, { id: 'down', impact: 'outage', startedAt: T0 - 500 });
    const res = await dismiss(orgA, 'down', 'down-u1');
    expect(res.status).toBe(409);
    expect(await code(res)).toBe('NOTICE_NOT_DISMISSABLE');
    const item = (await list(orgA, auth.admin())).items.find((i) => i.id === 'down');
    expect(item).toMatchObject({ dismissible: false, dismissed: false });
    await run(
      rk.kit.env.DB,
      `INSERT INTO status_incident_updates (id, incident_id, status, impact, body, posted_at)
       VALUES ('down-u2', 'down', 'resolved', 'outage', 'Resolved.', ?)`,
      [T0 - 100],
    );
    expect((await dismiss(orgA, 'down', 'down-u2')).status).toBe(204);
  });

  it('answers 404 for a note another org alone can see, and for a key', async () => {
    const res = await dismiss(orgA, 'b-only', 'b-only-u1');
    expect(res.status).toBe(404);
    expect(await code(res)).toBe('NOTICE_NOT_FOUND');
    const withdrawn = await dismiss(orgA, 'gone', 'gone-u1');
    expect(withdrawn.status).toBe(404);
    expect((await dismiss(orgA, 'pub', 'pub-u2', await key(orgA))).status).toBeGreaterThanOrEqual(
      401,
    );
    expect((await dismiss(orgB, 'pub', 'pub-u2', auth.user())).status).toBe(404);
  });

  it('lists a note resolved 13 days ago and not one resolved 15 days ago', async () => {
    const day = 86_400_000;
    await seedNote(rk.kit.env.DB, {
      id: 'res-13',
      startedAt: T0 - 20 * day,
      resolvedAt: T0 - 13 * day,
    });
    await seedNote(rk.kit.env.DB, {
      id: 'res-15',
      startedAt: T0 - 20 * day,
      resolvedAt: T0 - 15 * day,
    });
    const ids = (await list(orgA, await key(orgA))).items.map((i) => i.id);
    expect(ids).toContain('res-13');
    expect(ids).not.toContain('res-15');
  });
});
