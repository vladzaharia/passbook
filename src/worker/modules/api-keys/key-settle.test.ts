import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { all, run } from '../../platform/db.ts';
import { create, h, member, org, setup, teardown } from './test-kit.ts';

beforeEach(async () => {
  await setup();
  await run(h.env.DB, 'DELETE FROM api_keys');
  await run(h.env.DB, 'DELETE FROM idempotent_requests');
});
afterEach(() => {
  vi.restoreAllMocks();
  teardown();
});

const count = async () => (await all(h.env.DB, 'SELECT id FROM api_keys')).length;
const stored = async () =>
  JSON.stringify(await all(h.env.DB, 'SELECT body FROM idempotent_requests'));

/** The batch that adds an api key commits, then the call fails: a crash after the commit. */
function failAfterCommit() {
  const real = h.env.DB.batch.bind(h.env.DB);
  let armed = true;
  vi.spyOn(h.env.DB, 'batch').mockImplementation(async (statements) => {
    const before = await count();
    const done = await real(statements);
    if (armed && (await count()) > before) {
      armed = false;
      throw new Error('connection lost after commit');
    }
    return done;
  });
}

async function parent() {
  const { session } = await member('org_admin');
  const res = await create(session.headers, {
    orgId: org.id,
    name: 'CI',
    scopes: ['passes:read', 'api-keys:write'],
  });
  return { key: (await res.json()) as { id: string }, headers: session.headers };
}

describe('a secret answer commits with its work', () => {
  it('a create that committed and then failed replays on retry and never mints a second key', async () => {
    const { headers } = await parent();
    const before = await count();
    const post = () =>
      h.call('/api/v1/api-keys', {
        method: 'POST',
        headers: { ...headers, 'idempotency-key': 'c-1' },
        json: { orgId: org.id, name: 'New', scopes: ['passes:read'] },
      });
    failAfterCommit();
    expect((await post()).status).toBe(500);
    expect(await count()).toBe(before + 1);
    const retry = await post();
    expect(retry.status).toBe(201);
    expect(retry.headers.get('idempotent-replayed')).toBe('true');
    expect(((await retry.json()) as { secret?: string }).secret).toBeUndefined();
    expect(await count()).toBe(before + 1);
    expect(await stored()).not.toContain('"secret"');
  });

  it('a rotate that committed and then failed replays on retry and never mints a second successor', async () => {
    const { key, headers } = await parent();
    const post = () =>
      h.call(`/api/v1/api-keys/${key.id}/rotate`, {
        method: 'POST',
        headers: { ...headers, 'idempotency-key': 'r-1' },
        json: { orgId: org.id, overlapHours: 2 },
      });
    failAfterCommit();
    expect((await post()).status).toBe(500);
    expect(await count()).toBe(2);
    const retry = await post();
    expect(retry.status).toBe(201);
    expect(retry.headers.get('idempotent-replayed')).toBe('true');
    expect(await count()).toBe(2);
  });

  it('a mint whose claim was left unsettled is refused on retry, not run again', async () => {
    const { headers } = await parent();
    const before = await count();
    const body = { orgId: org.id, name: 'Lost', scopes: ['passes:read'] };
    const post = () =>
      h.call('/api/v1/api-keys', {
        method: 'POST',
        headers: { ...headers, 'idempotency-key': 'dead-1' },
        json: body,
      });
    // The claim of a first call that died before settling, old enough to have been reclaimed before.
    const first = await post();
    expect(first.status).toBe(201);
    await run(
      h.env.DB,
      'UPDATE idempotent_requests SET status = NULL, body = NULL, created_at = created_at - 960000',
    );
    const retry = await post();
    expect(retry.status).toBe(409);
    expect(await count()).toBe(before + 1);
  });

  it('a connection key that committed and then failed replays on retry and never mints a second key', async () => {
    const { headers } = await parent();
    const now = h.clock.now();
    await run(
      h.env.DB,
      `INSERT INTO connections (id, org_id, connector_type, name, created_at, updated_at)
       VALUES ('conn-settle', ?, 'zapier', 'Zaps', ?, ?)`,
      [org.id, now, now],
    );
    const before = await count();
    const post = () =>
      h.call('/api/v1/connections/conn-settle/zapier-key', {
        method: 'POST',
        headers: { ...headers, 'idempotency-key': 'z-1' },
      });
    failAfterCommit();
    expect((await post()).status).toBe(500);
    expect(await count()).toBe(before + 1);
    const retry = await post();
    expect(retry.status).toBe(201);
    expect(retry.headers.get('idempotent-replayed')).toBe('true');
    expect(await count()).toBe(before + 1);
  });
});
