import { beforeAll, describe, expect, it, vi } from 'vitest';
import { makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { grantScanMembership } from '../scan/test-kit.ts';
import { type RelayHarness, relayHarness } from './program-relay-test-fixtures.ts';
import { keyingDevice } from './tag-keying-test-fixtures.ts';

vi.mock('./ntag424/originality.ts', () => import('./program-originality-test-fixtures.ts'));

let h: RelayHarness;
beforeAll(async () => {
  h = await relayHarness({ pageKeying: true });
});

const create = async (headers: Record<string, string>, over: Record<string, unknown> = {}) => {
  const d = await keyingDevice(h);
  return h.call(headers, `/tag-jobs?orgId=${h.f.kit.org.id}`, {
    deviceId: d.scanner.id,
    kind: 'key',
    count: 1,
    keysetId: h.f.keyset.id,
    lock: 'none',
    ...over,
  });
};

describe('creating a key job', () => {
  it('is refused for nfc:write and nfc:program keys', async () => {
    for (const scopes of [['nfc:write'], ['nfc:program']]) {
      const r = await create((await h.key(scopes, {}, null)).headers);
      expect(r.status, scopes.join()).toBe(403);
    }
  });

  it('is refused for an operate-only staff session', async () => {
    const user = await makeUser(h.f.kit.fx);
    await grantScanMembership(h.f.kit.fx, h.f.kit.org.id, user.id, ['pass_operator']);
    const session = await makeSession(h.f.kit.fx, { userId: user.id, roles: ['user'] });
    const r = await create(session.headers);
    expect(r.status).toBe(403);
  });

  it('is refused for a keyset bound to a station key', async () => {
    await h.key(['nfc:program']);
    const r = await create((await h.key()).headers);
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(((await r.json()) as { code?: string }).code).toBe('TAG_KEYSET_REQUIRED');
  });
});
