import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { makeScanner } from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { sunKeyset } from '../scan/sun-test-fixtures.ts';
import type { ApiKeyAuthority } from './access.ts';
import { assertStationKeyset } from './service-station.ts';
import { create, f, h, member, org, setup, teardown } from './test-kit.ts';

beforeEach(setup);
afterEach(teardown);

/** A live station key whose keyset binding row is gone. */
async function unboundStation(keysetId: string) {
  const { session } = await member('org_admin');
  const res = await create(session.headers, {
    orgId: org.id,
    name: 'Station',
    scopes: ['nfc:program', 'api-keys:write'],
    keysetId,
    expiresAt: h.clock.now() + 30 * 86_400_000,
    ipAllow: ['198.51.100.0/24'],
  });
  expect(res.status, await res.clone().text()).toBe(201);
  const key = (await res.json()) as { id: string; secret: string };
  await run(h.env.DB, 'DELETE FROM api_key_keysets WHERE key_id = ?', [key.id]);
  return key;
}

describe('a station key without its keyset binding', () => {
  it('cannot mint a child on any keyset', async () => {
    const keyset = await sunKeyset({ env: h.env, fx: f(), clock: h.clock }, org.id);
    const parent = await unboundStation(keyset.id);
    // The mint path refuses a credential scope on a child earlier; this is the rule behind it.
    const authority = { kind: 'api_key', keyId: parent.id } as ApiKeyAuthority;
    const input = { scopes: ['nfc:program'], roles: [], keysetId: keyset.id } as never;
    await expect(
      assertStationKeyset(createServiceContext(h.env), authority, input, 'live'),
    ).rejects.toMatchObject({ code: 'API_KEY_KEYSET_REQUIRED' });
  });

  it('is not rotated into an unbound successor', async () => {
    const keyset = await sunKeyset({ env: h.env, fx: f(), clock: h.clock }, org.id);
    const parent = await unboundStation(keyset.id);
    const { session } = await member('org_admin');
    const res = await h.call(`/api/v1/api-keys/${parent.id}/rotate`, {
      method: 'POST',
      headers: session.headers,
      json: { orgId: org.id },
    });
    await expectProblem(res, 422, 'API_KEY_KEYSET_REQUIRED');
    expect(
      await first(h.env.DB, 'SELECT 1 FROM api_keys WHERE rotated_from = ?', [parent.id]),
    ).toBeNull();
  });
});

describe('the lineage code of a refused mint', () => {
  it('names the keyset first when a key has a terminal and an unknown keyset', async () => {
    const { session } = await member('org_admin');
    const terminal = await makeScanner(f(), { orgId: org.id, kind: 'terminal' });
    const res = await create(session.headers, {
      orgId: org.id,
      name: 'Lineage',
      scopes: ['nfc:program', 'scans:write'],
      expiresAt: h.clock.now() + 30 * 86_400_000,
      ipAllow: ['198.51.100.0/24'],
      terminalIds: [terminal.id],
      keysetId: 'no-such-keyset',
    });
    await expectProblem(res, 409, 'API_KEY_KEYSET_UNKNOWN');
    expect(await first(h.env.DB, "SELECT 1 FROM api_keys WHERE name = 'Lineage'")).toBeNull();
  });
});

describe('a station key on a page keying keyset', () => {
  async function stationOn(keysetId: string, name: string) {
    const { session } = await member('org_admin');
    return create(session.headers, {
      orgId: org.id,
      name,
      scopes: ['nfc:program', 'api-keys:write'],
      keysetId,
      expiresAt: h.clock.now() + 30 * 86_400_000,
      ipAllow: ['198.51.100.0/24'],
    });
  }

  it('is refused and writes no key or binding', async () => {
    const keyset = await sunKeyset({ env: h.env, fx: f(), clock: h.clock }, org.id, {
      perTag: true,
      pageKeying: true,
    });
    await expectProblem(await stationOn(keyset.id, 'Page'), 422, 'API_KEY_KEYSET_PAGE_KEYING');
    expect(await first(h.env.DB, "SELECT 1 FROM api_keys WHERE name = 'Page'")).toBeNull();
    expect(
      await first(h.env.DB, 'SELECT 1 FROM api_key_keysets WHERE keyset_id = ?', [keyset.id]),
    ).toBeNull();
  });

  it('still binds to a station keyset', async () => {
    const keyset = await sunKeyset({ env: h.env, fx: f(), clock: h.clock }, org.id);
    const res = await stationOn(keyset.id, 'Plain');
    expect(res.status, await res.clone().text()).toBe(201);
  });
});

describe('a child of a station key bound to a page keying keyset', () => {
  it('is refused', async () => {
    const plain = await sunKeyset({ env: h.env, fx: f(), clock: h.clock }, org.id);
    const page = await sunKeyset({ env: h.env, fx: f(), clock: h.clock }, org.id, {
      perTag: true,
      pageKeying: true,
    });
    const parent = await unboundStation(plain.id);
    await run(
      h.env.DB,
      'INSERT INTO api_key_keysets (key_id, keyset_id, created_at) VALUES (?, ?, ?)',
      [parent.id, page.id, h.clock.now()],
    );
    const authority = { kind: 'api_key', keyId: parent.id } as ApiKeyAuthority;
    const input = { scopes: ['nfc:program'], roles: [], keysetId: page.id } as never;
    await expect(
      assertStationKeyset(createServiceContext(h.env), authority, input, 'live', org.id),
    ).rejects.toMatchObject({ code: 'API_KEY_KEYSET_PAGE_KEYING' });
  });
});
