import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import {
  type Fixtures,
  fixtures,
  makeApiKey,
  makeEnv,
  makeOrg,
  makeSession,
  makeUser,
  type SessionFixture,
} from '../../../../test/helpers/index.ts';
import { setLimit } from '../../../../test/helpers/limits.ts';
import { createApp } from '../../app.ts';
import { denyAllStores } from '../../platform/auth.ts';
import { run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { createApiKeyStore } from '../api-keys/service.ts';
import { createSessionStore } from '../auth/sessions.ts';

let appEnv: AppEnv;
let fx: Fixtures;
let app: ReturnType<typeof createApp>;
let ownerA: SessionFixture;
let ownerB: SessionFixture;
let orgA: string;
let orgB: string;

async function addMember(orgId: string, userId: string) {
  const invitationId = fx.ids.id();
  const now = fx.clock.now();
  await run(
    appEnv.DB,
    `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
     SELECT ?, ?, primary_email, ?, ?, ?, ?, ? FROM users WHERE id = ?`,
    [invitationId, orgId, '["org_admin"]', fx.ids.token(), now, now + 3600_000, now, userId],
  );
  await run(
    appEnv.DB,
    `INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at)
     VALUES (?, ?, ?, ?, '["org_admin"]', ?)`,
    [fx.ids.id(), orgId, userId, invitationId, now],
  );
}

const call = (
  path: string,
  headers: Record<string, string>,
  init: { method?: string; body?: unknown } = {},
) =>
  app.request(
    path,
    {
      method: init.method ?? 'GET',
      headers: {
        ...headers,
        ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    },
    appEnv,
  );

const create = (orgId: string, who: { headers: Record<string, string> }, name = 'Kids Club') =>
  call(`/api/v1/orgs/${orgId}/brands`, who.headers, { method: 'POST', body: { name } });

beforeAll(async () => {
  appEnv = await makeEnv();
});

beforeEach(async () => {
  fx = fixtures(appEnv);
  ownerA = await makeSession(fx, { userId: (await makeUser(fx)).id });
  ownerB = await makeSession(fx, { userId: (await makeUser(fx)).id });
  orgA = (await makeOrg(fx)).id;
  orgB = (await makeOrg(fx)).id;
  await addMember(orgA, ownerA.userId);
  await addMember(orgB, ownerB.userId);
  app = createApp({
    stores: {
      ...denyAllStores,
      sessions: createSessionStore(appEnv, fx.clock),
      apiKeys: createApiKeyStore(appEnv, fx.clock),
    },
    clock: fx.clock,
  });
});

describe('brand slots of identity.managed', () => {
  it('lets a limit of 3 create two brands and refuses the third', async () => {
    await setLimit(env.DB, orgA, 'identity.managed', 3);
    expect((await create(orgA, ownerA)).status).toBe(201);
    expect((await create(orgA, ownerA, 'Two')).status).toBe(201);
    const res = await create(orgA, ownerA, 'Three');
    await expectProblem(res, 403, 'FEATURE_LIMIT_REACHED');
    const list = (await (await call(`/api/v1/orgs/${orgA}/brands`, ownerA.headers)).json()) as {
      items: { id: string | null; default: boolean }[];
      slots: { limit: number; brands: number };
    };
    expect(list.items[0]).toMatchObject({ id: null, default: true });
    expect(list.items).toHaveLength(3);
    expect(list.slots).toMatchObject({ limit: 3, brands: 2 });
  });

  it('admits one of two simultaneous creates at the last slot', async () => {
    await setLimit(env.DB, orgA, 'identity.managed', 2);
    const results = await Promise.all([create(orgA, ownerA, 'A'), create(orgA, ownerA, 'B')]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 403]);
  });

  it('allows none at a limit of 1 and any number with no limit', async () => {
    await setLimit(env.DB, orgA, 'identity.managed', 1);
    await expectProblem(await create(orgA, ownerA), 403, 'FEATURE_LIMIT_REACHED');
    await setLimit(env.DB, orgA, 'identity.managed', null);
    for (const n of ['a', 'b', 'c', 'd']) expect((await create(orgA, ownerA, n)).status).toBe(201);
  });

  it('refuses a plan with no managed identities', async () => {
    await setLimit(env.DB, orgA, 'identity.managed', 0);
    expect((await create(orgA, ownerA)).status).toBe(403);
  });
});

describe('brand lifecycle', () => {
  beforeEach(() => setLimit(env.DB, orgA, 'identity.managed', null));

  it('asks for a fresh sign-in to rename a brand with a live managed identity', async () => {
    const brand = (await (await create(orgA, ownerA)).json()) as { id: string; revision: number };
    const path = `/api/v1/orgs/${orgA}/brands/${brand.id}`;
    await run(
      env.DB,
      `INSERT INTO signing_identities
         (id, org_id, brand_id, label, pass_type_identifier, team_identifier, source, env_prefix, is_default, created_at, provenance, rotation, cert_pem)
       VALUES ('sid-b', ?, ?, 'm', 'pass.test.brand.a', 'TEAM123456', 'env', 'BRANDA', 0, 1, 'managed', 'auto', 'PEM')`,
      [orgA, brand.id],
    );
    const stale = (await makeSession(fx, { userId: ownerA.userId, authTime: null })).headers;
    await expectProblem(
      await call(path, stale, {
        method: 'PATCH',
        body: { name: 'Renamed', expectedRevision: brand.revision },
      }),
      403,
      'STEP_UP_REQUIRED',
    );
    const same = await call(path, stale, {
      method: 'PATCH',
      body: { branding: { accent: '#112233' }, expectedRevision: brand.revision },
    });
    expect(same.status).toBe(200);

    // A fresh sign-in renames it, and the audit row keeps both names.
    const fresh = (await makeSession(fx, { userId: ownerA.userId })).headers;
    const renamed = await call(path, fresh, {
      method: 'PATCH',
      body: { name: 'Renamed', expectedRevision: brand.revision + 1 },
    });
    expect(renamed.status).toBe(200);
    const audit = await env.DB.prepare(
      "SELECT detail FROM audit_log WHERE org_id = ? AND target_id = ? AND action = 'brand.renamed'",
    )
      .bind(orgA, brand.id)
      .first<{ detail: string }>();
    expect(JSON.parse(audit?.detail ?? '{}')).toMatchObject({
      from: expect.any(String),
      to: 'Renamed',
    });

    // A key is never asked to step up: it needs the identity grant on top of brand:manage.
    const plain = await makeApiKey(fx, { orgId: orgA, scopes: ['brand:manage'] });
    await expectProblem(
      await call(path, plain.headers, {
        method: 'PATCH',
        body: { name: 'By key', expectedRevision: brand.revision + 2 },
      }),
      403,
      'MISSING_SCOPE',
    );
    const granted = await makeApiKey(fx, {
      orgId: orgA,
      scopes: ['brand:manage', 'identities:write'],
      expiresAt: fx.clock.now() + 30 * 86_400_000,
    });
    const byKey = await call(path, granted.headers, {
      method: 'PATCH',
      body: { name: 'By key', expectedRevision: brand.revision + 2 },
    });
    expect(byKey.status, await byKey.clone().text()).toBe(200);
  });

  it('edits with a revision and refuses a stale one', async () => {
    const brand = (await (await create(orgA, ownerA)).json()) as { id: string; revision: number };
    const path = `/api/v1/orgs/${orgA}/brands/${brand.id}`;
    const ok = await call(path, ownerA.headers, {
      method: 'PATCH',
      body: { name: 'Renamed', branding: { accent: '#112233' }, expectedRevision: brand.revision },
    });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({
      name: 'Renamed',
      revision: 2,
      branding: { accent: '#112233' },
    });
    await expectProblem(
      await call(path, ownerA.headers, {
        method: 'PATCH',
        body: { name: 'Again', expectedRevision: brand.revision },
      }),
      409,
      'BRAND_CHANGED',
    );
    const audit = await env.DB.prepare(
      'SELECT action FROM audit_log WHERE org_id = ? AND target_id = ? ORDER BY id',
    )
      .bind(orgA, brand.id)
      .all<{ action: string }>();
    expect(audit.results.map((r) => r.action)).toEqual(['brand.created', 'brand.renamed']);
  });

  it('archives an unused brand and frees its slot, and refuses one a template uses', async () => {
    await setLimit(env.DB, orgA, 'identity.managed', 2);
    const brand = (await (await create(orgA, ownerA)).json()) as { id: string };
    const used = `tpl-${brand.id}`;
    await run(
      env.DB,
      `INSERT INTO templates (id, org_id, slug, name, origin, created_at, updated_at, brand_id)
       VALUES (?, ?, 'used', 'Used', 'uploaded', 1, 1, ?)`,
      [used, orgA, brand.id],
    );
    const path = `/api/v1/orgs/${orgA}/brands/${brand.id}`;
    await expectProblem(
      await call(path, ownerA.headers, { method: 'DELETE' }),
      409,
      'BRAND_IN_USE',
    );
    await run(env.DB, 'UPDATE templates SET brand_id = NULL WHERE id = ?', [used]);
    const res = await call(path, ownerA.headers, { method: 'DELETE' });
    expect(await res.json()).toMatchObject({ status: 'archived' });
    expect((await create(orgA, ownerA, 'Replacement')).status).toBe(201);
  });

  it('refuses to archive a brand a moved template still releases under', async () => {
    await setLimit(env.DB, orgA, 'identity.managed', 2);
    const brand = (await (await create(orgA, ownerA)).json()) as { id: string };
    const tpl = `rel-${brand.id}`;
    await run(
      env.DB,
      `INSERT INTO templates (id, org_id, slug, name, origin, created_at, updated_at, brand_id)
       VALUES (?, ?, 'rel', 'Rel', 'baked', 1, 1, ?)`,
      [tpl, orgA, brand.id],
    );
    await run(
      env.DB,
      `INSERT INTO template_versions (template_id, version, manifest, pass_json, created_at)
       VALUES (?, '1', '{}', '{}', 1)`,
      [tpl],
    );
    await run(env.DB, "UPDATE templates SET active_version = '1' WHERE id = ?", [tpl]);
    const hex = (n: number) => n.toString(16).padStart(64, '0');
    await run(
      env.DB,
      `INSERT INTO template_releases (id, template_id, org_id, mode, provider, generation, version, candidate_hash,
         content_hash, adapter_revision, adapter_capabilities, audience_policy_revision, source, action, created_at, brand_id)
       VALUES (?, ?, ?, 'live', 'apple', 1, '1', ?, ?, 1, '["apple-passkit"]', 1, 'system', 'system', 1, ?)`,
      [`${tpl}-r`, tpl, orgA, hex(1), hex(2), brand.id],
    );
    await run(env.DB, 'UPDATE templates SET brand_id = NULL WHERE id = ?', [tpl]);
    await expectProblem(
      await call(`/api/v1/orgs/${orgA}/brands/${brand.id}`, ownerA.headers, { method: 'DELETE' }),
      409,
      'BRAND_IN_USE',
    );
  });

  it('refuses a template of another org or a global template carrying a brand', async () => {
    const brand = (await (await create(orgA, ownerA)).json()) as { id: string };
    const insert = (org: string | null) =>
      run(
        env.DB,
        `INSERT INTO templates (id, org_id, slug, name, origin, created_at, updated_at, brand_id)
         VALUES (?, ?, 'x', 'X', 'uploaded', 1, 1, ?)`,
        [fx.ids.id(), org, brand.id],
      );
    await expect(insert(orgB)).rejects.toThrow();
    await expect(insert(null)).rejects.toThrow();
  });

  it('refuses moving a template to a brand of another org', async () => {
    const brand = (await (await create(orgA, ownerA)).json()) as { id: string };
    const id = fx.ids.id();
    await run(
      env.DB,
      `INSERT INTO templates (id, org_id, slug, name, origin, created_at, updated_at)
       VALUES (?, ?, 'y', 'Y', 'uploaded', 1, 1)`,
      [id, orgB],
    );
    await expect(
      run(env.DB, 'UPDATE templates SET brand_id = ? WHERE id = ?', [brand.id, id]),
    ).rejects.toThrow();
  });
});

describe('brand list paging', () => {
  beforeEach(() => setLimit(env.DB, orgA, 'identity.managed', null));

  it('pages by cursor, with the organization first and slots on every page', async () => {
    for (let i = 0; i < 3; i++) await create(orgA, ownerA);
    type Page = { items: { id: string | null }[]; nextCursor: string | null; slots: unknown };
    const get = async (qs: string) =>
      (await (await call(`/api/v1/orgs/${orgA}/brands${qs}`, ownerA.headers)).json()) as Page;
    const first = await get('?limit=2');
    expect(first.items.length).toBe(3);
    expect(first.items[0]?.id).toBeNull();
    expect(first.nextCursor).toBe(first.items.at(-1)?.id);
    const rest = await get(`?limit=5&cursor=${first.nextCursor}`);
    expect(rest.items.length).toBe(1);
    expect(rest.nextCursor).toBeNull();
    expect(rest.slots).toEqual(first.slots);
    const all = [...first.items, ...rest.items].map((b) => b.id);
    expect(new Set(all).size).toBe(all.length);
  });
});

describe('tenant isolation and keys', () => {
  beforeEach(() => setLimit(env.DB, orgA, 'identity.managed', null));

  it("answers 404 for org A's brand to org B, and 403 for its list", async () => {
    const brand = (await (await create(orgA, ownerA)).json()) as { id: string };
    const res = await call(`/api/v1/orgs/${orgB}/brands/${brand.id}`, ownerB.headers);
    await expectProblem(res, 404, 'BRAND_NOT_FOUND');
    expect((await call(`/api/v1/orgs/${orgA}/brands`, ownerB.headers)).status).toBe(403);
    expect(
      (await call(`/api/v1/orgs/${orgA}/brands/${brand.id}`, ownerB.headers, { method: 'DELETE' }))
        .status,
    ).toBe(403);
  });

  it('works with a brand:manage key and refuses a read-only one on a write', async () => {
    const key = await makeApiKey(fx, { orgId: orgA, scopes: ['brand:manage'] });
    expect((await create(orgA, key)).status).toBe(201);
    expect((await call(`/api/v1/orgs/${orgA}/brands`, key.headers)).status).toBe(200);
    const reader = await makeApiKey(fx, { orgId: orgA, scopes: ['org:read'] });
    expect((await call(`/api/v1/orgs/${orgA}/brands`, reader.headers)).status).toBe(200);
    expect((await create(orgA, reader)).status).toBe(403);
    const none = await call(`/api/v1/orgs/${orgA}/brands`, {});
    expect(none.status).toBe(401);
  });
});
