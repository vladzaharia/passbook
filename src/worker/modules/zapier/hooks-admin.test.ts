import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { STEP_UP_SECONDS } from '../../../shared/sign-in.ts';
import { run } from '../../platform/db.ts';
import { grantScanMembership } from '../scan/test-kit.ts';
import { auditOf, BASE, GOOD } from '../webhooks/api-test-fixtures.ts';
import {
  connection,
  hookRow,
  mintKey,
  setupWorld,
  subscribe,
  type World,
} from './hooks-test-fixtures.ts';

let w: World;
let admin: Record<string, string>;
let key: Record<string, string>;
let keyId: string;
let connectionId: string;
let hookId: string;

const db = () => w.api.rig.db;
const path = (conn: string, hook: string) => `/api/v1/connections/${conn}/zapier-hooks/${hook}`;
const removed = (hook: string) =>
  auditOf(db(), 'webhook.endpoint.delete').then((a) => a.filter((x) => x.target_id === hook));

beforeAll(async () => {
  w = await setupWorld();
});
afterAll(() => w.net.restore());
beforeEach(async () => {
  await run(db(), 'DELETE FROM webhook_endpoints');
  admin = await w.api.member(['org_admin']);
  connectionId = await connection(w.api, w.orgId);
  const minted = await mintKey(w.api, connectionId, admin);
  key = minted.headers;
  keyId = minted.id;
  hookId = (await subscribe(w.api, key, 1)).json.id;
});

describe('an admin removes one hook of a Zapier connection', () => {
  it('deletes it, audits who and which host, and leaves the key working', async () => {
    const res = await w.api.call('DELETE', path(connectionId, hookId), undefined, admin);
    expect(res.status).toBe(204);
    expect(await hookRow(db(), hookId)).toBeNull();
    const audit = await removed(hookId);
    expect(audit).toHaveLength(1);
    expect(JSON.parse(audit[0]?.detail ?? '{}')).toMatchObject({
      by: 'admin',
      owner: connectionId,
      host: 'hooks.zapier.com',
    });
    expect((await w.api.call('GET', '/api/v1/zapier/me', undefined, key)).status).toBe(200);
    expect(keyId).toBeTruthy();
  });

  it('needs integrations:manage', async () => {
    const reader = await w.api.member(['read_only']);
    const res = await w.api.call('DELETE', path(connectionId, hookId), undefined, reader);
    expect(res.status).toBe(403);
    expect(await hookRow(db(), hookId)).toMatchObject({ status: 'active' });
    const integration = await w.api.member(['integration_admin']);
    expect(
      (await w.api.call('DELETE', path(connectionId, hookId), undefined, integration)).status,
    ).toBe(204);
  });

  it('needs a recent sign-in', async () => {
    const { fx, clock } = w.api.rig.kit;
    const user = await makeUser(fx);
    await grantScanMembership(fx, w.orgId, user.id, ['org_admin']);
    const stale = (
      await makeSession(fx, {
        userId: user.id,
        authTime: clock.now() - (STEP_UP_SECONDS + 60) * 1000,
      })
    ).headers;
    const res = await w.api.call('DELETE', path(connectionId, hookId), undefined, stale);
    expect(res.status).toBe(403);
    expect(res.json.code).toBe('STEP_UP_REQUIRED');
    expect(await hookRow(db(), hookId)).toMatchObject({ status: 'active' });
  });

  it("is not found for another org's connection, another connection's hook, a connection of another type, and a Test session on a Live hook", async () => {
    const otherOrg = await w.api.otherOrg();
    const foreign = await connection(w.api, otherOrg);
    const sibling = await connection(w.api, w.orgId);
    const other = await connection(w.api, w.orgId, 'csv_url');
    const testAdmin = await w.api.member(['org_admin'], { mode: 'test' });
    const attempts: [string, Record<string, string>][] = [
      [path(foreign, hookId), admin],
      [path(sibling, hookId), admin],
      [path(other, hookId), admin],
      [path(connectionId, 'missing'), admin],
      [path(connectionId, hookId), testAdmin],
    ];
    for (const [url, headers] of attempts) {
      expect((await w.api.call('DELETE', url, undefined, headers)).status).toBe(404);
      expect(await hookRow(db(), hookId)).toMatchObject({ status: 'active' });
    }
    expect(await removed(hookId)).toHaveLength(0);
  });

  it('is Live only: a Test admin gets CONNECTION_NOT_FOUND and the hook stays', async () => {
    const testAdmin = await w.api.member(['org_admin'], { mode: 'test' });
    await expectProblem(
      await w.api.call('DELETE', path(connectionId, hookId), undefined, testAdmin),
      404,
      'CONNECTION_NOT_FOUND',
    );
    expect(await hookRow(db(), hookId)).toMatchObject({ status: 'active' });
    expect((await w.api.call('DELETE', path(connectionId, hookId), undefined, admin)).status).toBe(
      204,
    );
  });

  it('does not reach an endpoint no connection owns', async () => {
    const plain = (await w.api.call('POST', BASE, { orgId: w.orgId, ...GOOD }, admin)).json.endpoint
      .id as string;
    await expectProblem(
      await w.api.call('DELETE', path(connectionId, plain), undefined, admin),
      404,
      'WEBHOOK_ENDPOINT_NOT_FOUND',
    );
    expect(await hookRow(db(), plain)).toMatchObject({ status: 'active' });
  });
});

describe('the generic endpoint routes on an owned hook', () => {
  it('answer 409 WEBHOOK_ENDPOINT_OWNED to patch, delete, rotate and test, and change nothing', async () => {
    const url = `${BASE}/${hookId}?orgId=${w.orgId}`;
    const calls: [string, string, unknown][] = [
      ['PATCH', url, { description: 'x' }],
      ['DELETE', url, undefined],
      ['POST', `${BASE}/${hookId}/secret?orgId=${w.orgId}`, {}],
      ['POST', `${BASE}/${hookId}/test?orgId=${w.orgId}`, { eventType: 'pass.issued' }],
    ];
    for (const [method, target, body] of calls) {
      const res = await w.api.call(method, target, body, admin);
      expect(res.status, `${method} ${target}: ${res.text}`).toBe(409);
      expect(res.json.code).toBe('WEBHOOK_ENDPOINT_OWNED');
    }
    expect(await hookRow(db(), hookId)).toMatchObject({ status: 'active' });
    expect(w.net.calls).toHaveLength(0);
  });
});

describe('why a hook is disabled', () => {
  it("is 'revoked' when its key is revoked, and the reason is cleared when it resumes", async () => {
    const res = await w.api.call(
      'DELETE',
      `/api/v1/api-keys/${keyId}?orgId=${w.orgId}`,
      undefined,
      admin,
    );
    expect(res.status).toBe(200);
    expect(await hookRow(db(), hookId)).toMatchObject({
      status: 'disabled',
      disabled_reason: 'revoked',
    });
    await run(
      db(),
      "UPDATE webhook_endpoints SET status = 'active', disabled_at = NULL, disabled_reason = NULL WHERE id = ?",
      [hookId],
    );
    expect(await hookRow(db(), hookId)).toMatchObject({ status: 'active', disabled_reason: null });
  });

  it("defaults to 'revoked' for an owned hook disabled with no reason, and to none for a plain endpoint", async () => {
    const plain = (await w.api.call('POST', BASE, { orgId: w.orgId, ...GOOD }, admin)).json.endpoint
      .id as string;
    for (const id of [hookId, plain])
      await run(
        db(),
        "UPDATE webhook_endpoints SET status = 'disabled', disabled_at = 1 WHERE id = ?",
        [id],
      );
    expect(await hookRow(db(), hookId)).toMatchObject({ disabled_reason: 'revoked' });
    expect(await hookRow(db(), plain)).toMatchObject({ disabled_reason: null });
  });
});
