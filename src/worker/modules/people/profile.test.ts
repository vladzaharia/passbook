import { beforeAll, describe, expect, it } from 'vitest';
import { makeEnv } from '../../../../test/helpers/env.ts';
import {
  fixtures,
  makeApiKey,
  makeOrg,
  makePass,
  makeScanner,
  makeScanStaff,
  makeSession,
  makeTemplate,
  TEST_NOW,
} from '../../../../test/helpers/factories.ts';
import {
  MyProfileSchema,
  PersonalProfileSchema,
} from '../../../shared/contracts/person-profile.ts';
import { STEP_UP_SECONDS } from '../../../shared/sign-in.ts';
import { createApp } from '../../app.ts';
import { ManualClock } from '../../platform/clock.ts';
import { all, first, run } from '../../platform/db.ts';
import { createServiceContext, type ServiceContext } from '../../platform/service-context.ts';
import { createAuthStores } from '../../stores.ts';
import { profileHttp } from './profile-test-fixtures.ts';

const clock = new ManualClock(TEST_NOW);
let ctx: ServiceContext;
beforeAll(async () => {
  ctx = createServiceContext(await makeEnv(), { clock });
});

async function view(res: Response) {
  expect(res.status).toBe(200);
  expect(res.headers.get('cache-control')).toContain('no-store');
  const data = PersonalProfileSchema.parse(await res.json());
  expect(data.etag).toBe(res.headers.get('etag'));
  return data;
}
describe('my private details', () => {
  it('keeps prior versions behind fresh same-account access even after removal', async () => {
    const f = await profileHttp(ctx);
    const other = await profileHttp(ctx);
    const initial = await view(await f.get());
    expect(initial.preferredNameChangedAt).toBeNull();
    const { etag } = await (await f.patch({ preferredName: 'Alex' }, initial.etag, 'save')).json<{
      etag: string;
    }>();
    await f.patch({ preferredName: null }, etag, 'remove');
    const mine = await f.history();
    expect(mine.headers.get('cache-control')).toContain('no-store');
    expect(await mine.json()).toEqual({
      items: [
        { revision: 2, value: null, changedAt: TEST_NOW },
        { revision: 1, value: 'Alex', changedAt: TEST_NOW },
      ],
    });
    expect((await view(await f.get())).preferredNameChangedAt).toBe(TEST_NOW);
    expect(await (await f.history(other.headers)).json()).toEqual({ items: [] });
    const wrong = { ...other.headers, 'x-passbook-account': f.owner.id };
    expect((await f.get(wrong)).status).toBe(403);
    expect((await f.history(wrong)).status).toBe(403);
    expect((await f.history(await f.login('magic_link'))).status).toBe(403);
    const old = await f.login('oidc', 'web', TEST_NOW - (STEP_UP_SECONDS + 1) * 1000);
    expect((await f.history(old)).status).toBe(403);
  });
  it('offers a link only to an email session, and refuses keys and staff app sessions', async () => {
    const f = await profileHttp(ctx);
    const email = await f.login('magic_link');
    const ready = await view(await f.get());
    expect(Object.values(ready.fields).every((value) => value === null)).toBe(true);
    const saved = await f.patch({ preferredName: 'Private' }, ready.etag, 'initial');
    expect(saved.status).toBe(200);
    const setup = await f.get(email);
    expect(MyProfileSchema.parse(await setup.json())).toEqual({
      state: 'setup',
      signInUrl: '/auth/oidc/start?next=/account',
    });
    expect(setup.headers.has('etag')).toBe(false);
    expect(setup.headers.get('cache-control')).toContain('no-store');
    expect((await f.patch({ preferredName: null }, ready.etag, 'mail', email)).status).toBe(403);
    const denied: Record<string, string>[] = [
      {},
      { authorization: 'Bearer pbtry_invalid' },
      await f.login('oidc', 'app'),
    ];
    for (const headers of denied) expect([401, 403, 404]).toContain((await f.get(headers)).status);
  });
  it('refuses real non-personal principals and a revoked step-up independently of pass access', async () => {
    const f = await profileHttp(ctx);
    const fx = fixtures(ctx.env, clock);
    const org = await makeOrg(fx);
    const pass = await makePass(fx, {
      orgId: org.id,
      template: makeTemplate().resolved,
      ownerUserId: f.owner.id,
    });
    const staff = await makeScanStaff(fx, { orgId: org.id, role: 'manager' });
    const scanner = await makeScanner(fx, { orgId: org.id });
    const attended = await makeScanner(fx, {
      orgId: org.id,
      staffId: staff.id,
      staffSince: TEST_NOW,
      staffSeenAt: TEST_NOW,
    });
    const key = await makeApiKey(fx, { orgId: org.id });
    const tenant = await makeSession(fx, { userId: f.owner.id, amr: 'org_sso', scopeOrg: org.id });
    const emergency = await makeSession(fx, {
      userId: f.owner.id,
      roles: ['admin'],
      amr: 'breakglass',
    });
    const stores = createAuthStores(ctx.env, ctx.clock);
    expect(await stores.apiKeys.resolve(key.secret)).toBeTruthy();
    expect(await stores.scanners.resolve(scanner.token, 'cookie')).toBeTruthy();
    expect(await stores.scanners.resolve(attended.token, 'cookie')).toBeTruthy();
    expect(await stores.sessions.resolve(tenant.cookieValue)).toMatchObject({
      amr: 'org_sso',
      scopeOrg: org.id,
    });
    expect(await stores.sessions.resolve(emergency.cookieValue)).toMatchObject({
      amr: 'breakglass',
    });
    const app = createApp({ stores, clock: ctx.clock });
    const details = await view(await f.get());
    const saved = await f.patch(
      { preferredName: 'Private test data' },
      details.etag,
      'initial-proof',
    );
    expect(saved.status).toBe(200);
    const current = await view(await f.get());
    const stranger = await profileHttp(ctx);
    const wrong = { ...stranger.headers, 'x-passbook-account': f.owner.id };
    for (const headers of [
      tenant.headers,
      emergency.headers,
      key.headers,
      scanner.headers,
      attended.headers,
      wrong,
    ]) {
      const response = await app.request(f.url, { headers }, ctx.env);
      expect([401, 403, 404]).toContain(response.status);
      expect(await response.text()).not.toContain('Private test data');
      const patch = await app.request(
        f.url,
        {
          method: 'PATCH',
          headers: {
            ...headers,
            'content-type': 'application/json',
            'idempotency-key': 'refused',
            'if-match': current.etag,
          },
          body: JSON.stringify({ preferredName: 'Denied' }),
        },
        ctx.env,
      );
      expect([401, 403, 404]).toContain(patch.status);
    }
    await run(ctx.env.DB, 'UPDATE sessions SET revoked_at=? WHERE id_hash=?', [
      TEST_NOW,
      f.principal.sessionId,
    ]);
    const attempt = await f.patch({ preferredName: null }, current.etag, 'revoked-proof');
    expect([401, 403]).toContain(attempt.status);
    expect(await attempt.text()).not.toContain('Private test data');
    const mail = await f.login('magic_link');
    const held = await app.request(
      `https://wallet.test/api/v1/me/passes/${pass.id}`,
      { headers: mail },
      ctx.env,
    );
    expect(held.status).toBe(200);
    expect(await held.text()).not.toContain('Private test data');
    expect(await view(await f.get(await f.login()))).toEqual(current);
  });
  it('checks CSRF, freshness, ownership, request keys, field allowlist and If-Match before committing', async () => {
    const f = await profileHttp(ctx);
    const { etag } = await view(await f.get());
    const body = { preferredName: 'First' };
    expect(
      (await f.patch(body, etag, 'wrong', { ...f.headers, 'x-csrf-token': 'wrong' })).status,
    ).toBe(403);
    expect(
      (await f.patch(body, etag, 'cross', { ...f.headers, 'sec-fetch-site': 'cross-site' })).status,
    ).toBe(403);
    const stale = await f.login('oidc', 'web', TEST_NOW - STEP_UP_SECONDS * 1000 - 1);
    expect(await (await f.patch(body, etag, 'stale', stale)).json()).toMatchObject({
      code: 'STEP_UP_REQUIRED',
    });
    const other = await profileHttp(ctx);
    expect((await other.patch(body, etag, 'other')).status).toBe(412);
    expect((await f.patch(body, '*', 'wildcard')).status).toBe(412);
    expect((await f.patch(body, etag, '')).status).toBe(400);
    for (const change of [
      {},
      { ...body, userId: other.owner.id },
      { ...body, verified: true },
      { preferredName: '\n' },
      { preferredName: 'A'.repeat(81) },
    ])
      expect([400, 422]).toContain((await f.patch(change, etag, 'bad')).status);
    expect(await view(await f.get())).toMatchObject({ etag, fields: { preferredName: null } });
  });
  it('lets exactly one tab save, replays only the identical request and keeps activity value-free', async () => {
    const f = await profileHttp(ctx);
    const { etag } = await view(await f.get());
    const values = ['First synthetic', 'Second synthetic'];
    const saves = await Promise.all(
      values.map((name) => f.patch({ preferredName: name }, etag, `key-${name}`)),
    );
    expect(saves.map((r) => r.status).sort()).toEqual([200, 412]);
    const winner = saves.findIndex((r) => r.status === 200);
    const preferredName = values[winner]!;
    const receipt = await saves[winner]!.json();
    const updated = await view(await f.get());
    expect(receipt).toEqual({ etag: updated.etag });
    expect(updated.fields.preferredName).toBe(preferredName);
    const key = `key-${preferredName}`;
    const again = await f.patch({ preferredName }, etag, key);
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual(receipt);
    expect((await f.patch({ preferredName: null }, etag, key)).status).toBe(409);
    const person = await first<{ id: string }>(
      ctx.env.DB,
      'SELECT id FROM people WHERE user_id=?',
      [f.owner.id],
    );
    for (const table of ['profile_writes', 'person_fields', 'person_field_versions']) {
      const rows = await all(ctx.env.DB, `SELECT * FROM ${table} WHERE person_id=?`, [person!.id]);
      expect(rows).toHaveLength(1);
      expect(JSON.stringify(rows)).not.toContain(preferredName);
    }
    const removed = await f.patch({ preferredName: null }, updated.etag, 'remove');
    expect(removed.status).toBe(200);
    expect((await view(await f.get())).fields.preferredName).toBeNull();
    expect(await (await f.patch({ preferredName }, etag, key)).json()).toEqual(receipt);
    const log = await f.activity('?limit=1');
    expect(log.status).toBe(200);
    const firstPage = (await log.json()) as { items: unknown[]; nextCursor: string };
    expect(firstPage.items).toEqual([
      { id: expect.any(String), operation: 'remove', field: 'preferred_name', createdAt: TEST_NOW },
    ]);
    const older = await f.activity(`?limit=1&cursor=${firstPage.nextCursor}`);
    expect(await older.json()).toEqual({
      items: [
        { id: expect.any(String), operation: 'set', field: 'preferred_name', createdAt: TEST_NOW },
      ],
      nextCursor: null,
    });
    const stranger = await profileHttp(ctx);
    expect(await (await stranger.activity(`?cursor=${firstPage.nextCursor}`)).json()).toEqual({
      items: [],
      nextCursor: null,
    });
    await expect(
      run(ctx.env.DB, 'UPDATE person_field_versions SET ciphertext=? WHERE person_id=?', [
        new Uint8Array([1]),
        person!.id,
      ]),
    ).rejects.toThrow(/immutable/);
    expect(
      await all(
        ctx.env.DB,
        'SELECT revision FROM person_field_versions WHERE person_id=? ORDER BY revision',
        [person!.id],
      ),
    ).toEqual([{ revision: 1 }, { revision: 2 }]);
  });
  it('deduplicates concurrent retries and rejects a stale receipt after account recovery', async () => {
    const f = await profileHttp(ctx);
    const { etag } = await view(await f.get());
    const retry = () => f.patch({ preferredName: 'Repeated' }, etag, 'same-key');
    const results = await Promise.all([retry(), retry()]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    expect(await results[0].json()).toEqual(await results[1].json());
    await run(ctx.env.DB, 'UPDATE people SET recovery_epoch=recovery_epoch+1 WHERE user_id=?', [
      f.owner.id,
    ]);
    expect((await retry()).status).toBe(412);
  });
});
