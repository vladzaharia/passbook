import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { makeApiKey } from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { f, h, member, org, other, setup, teardown } from './test-kit.ts';

let session: Record<string, string>;
let seq = 0;

beforeAll(async () => {
  await setup();
  session = (await member('org_admin')).session.headers;
});
afterAll(teardown);

async function connection(orgId = org.id, type = 'zapier') {
  const id = `conn-read-${++seq}`;
  const now = h.clock.now();
  await run(
    h.env.DB,
    `INSERT INTO connections (id, org_id, connector_type, name, created_at, updated_at)
     VALUES (?, ?, ?, 'Zaps', ?, ?)`,
    [id, orgId, type, now, now],
  );
  return id;
}

const url = (id: string) => `/api/v1/connections/${id}/zapier-key`;
const mint = (id: string, headers = session) => h.call(url(id), { method: 'POST', headers });
const read = (id: string, headers = session) => h.call(url(id), { headers });
const testSession = () => ({ ...session, 'x-passbook-mode': 'test' });

describe('GET /connections/{id}/zapier-key', () => {
  it('is 404 until a key is made', async () => {
    await expectProblem(await read(await connection()), 404, 'CONNECTION_KEY_NOT_FOUND');
  });

  it('returns the key of the caller mode and never the secret', async () => {
    const id = await connection();
    const live = (await (await mint(id)).json()) as { id: string; secret: string };
    const test = (await (await mint(id, testSession())).json()) as { id: string; secret: string };
    expect(test.id).not.toBe(live.id);
    const liveRead = await read(id);
    expect(liveRead.status).toBe(200);
    const text = await liveRead.text();
    expect(text).not.toContain(live.secret);
    expect(text).not.toContain(test.secret);
    const body = JSON.parse(text) as { id: string; mode: string; prefix: string };
    expect(body).toMatchObject({ id: live.id, mode: 'live' });
    expect(Object.keys(body)).not.toContain('secret');
  });

  it('answers a Test principal as connection detail does, Live key or not (D8a)', async () => {
    const id = await connection();
    await mint(id);
    await mint(id, testSession());
    const detail = await h.call(`/api/v1/connections/${id}`, { headers: testSession() });
    await expectProblem(detail, 404, 'CONNECTION_NOT_FOUND');
    await expectProblem(await read(id, testSession()), 404, 'CONNECTION_NOT_FOUND');
    await expectProblem(
      await read(await connection(org.id, 'webhook-push'), testSession()),
      404,
      'CONNECTION_NOT_FOUND',
    );
  });

  it('finds the key after its connection is renamed', async () => {
    const id = await connection();
    const key = (await (await mint(id)).json()) as { id: string };
    await run(h.env.DB, "UPDATE connections SET name = 'Renamed' WHERE id = ?", [id]);
    expect(((await (await read(id)).json()) as { id: string }).id).toBe(key.id);
  });

  it("is 404 for another org's connection", async () => {
    await expectProblem(await read(await connection(other.id)), 404, 'CONNECTION_NOT_FOUND');
  });

  it('is 422 for a connection that is not Zapier, as the mint is', async () => {
    const id = await connection(org.id, 'webhook-push');
    await expectProblem(await read(id), 422, 'CONNECTION_NOT_ZAPIER');
    await expectProblem(await mint(id), 422, 'CONNECTION_NOT_ZAPIER');
  });

  it('skips a revoked key', async () => {
    const id = await connection();
    const key = (await (await mint(id)).json()) as { id: string };
    await run(h.env.DB, 'UPDATE api_keys SET revoked_at = ? WHERE id = ?', [h.clock.now(), key.id]);
    await expectProblem(await read(id), 404, 'CONNECTION_KEY_NOT_FOUND');
  });

  it('skips a key past its retire_at', async () => {
    const id = await connection();
    const key = (await (await mint(id)).json()) as { id: string };
    await run(h.env.DB, 'UPDATE api_keys SET retire_at = ? WHERE id = ?', [
      h.clock.now() - 1,
      key.id,
    ]);
    await expectProblem(await read(id), 404, 'CONNECTION_KEY_NOT_FOUND');
  });

  it('reads under the key list authority: integrations:read, no step-up', async () => {
    const id = await connection();
    await mint(id);
    const reader = (await member('read_only')).session.headers;
    expect((await read(id, reader)).status).toBe(200);
    const operator = (await member('pass_operator')).session.headers;
    expect((await read(id, operator)).status).toBe(403);
  });

  it('a key needs api-keys:write', async () => {
    const id = await connection();
    await mint(id);
    const missing = await makeApiKey(f(), { orgId: org.id, scopes: ['connections:read'] });
    await expectProblem(await read(id, missing.headers), 403, 'MISSING_SCOPE');
    const ok = await makeApiKey(f(), {
      orgId: org.id,
      scopes: ['connections:read', 'api-keys:write'],
    });
    expect((await read(id, ok.headers)).status).toBe(200);
  });

  it('refuses a key without connections:read, and the key of another org', async () => {
    const id = await connection();
    await mint(id);
    const noRead = await makeApiKey(f(), { orgId: org.id, scopes: ['api-keys:write'] });
    await expectProblem(await read(id, noRead.headers), 403, 'MISSING_SCOPE');
    const foreign = await makeApiKey(f(), {
      orgId: other.id,
      scopes: ['connections:read', 'api-keys:write'],
    });
    await expectProblem(await read(id, foreign.headers), 404, 'CONNECTION_NOT_FOUND');
  });
});
