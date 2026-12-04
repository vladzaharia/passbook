import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { verifyChallenge } from '../../../../sdk/typescript/src/index.ts';
import { first, run } from '../../platform/db.ts';
import { type Api, BASE, GOOD, setupApi, wipe } from './api-test-fixtures.ts';
import {
  type Call,
  deliverNow,
  deliveryOf,
  endpointOf,
  endpointWithSecret,
  type Net,
  seedSecret,
  stubNet,
} from './deliver-test-fixtures.ts';
import type { EndpointRow } from './repo-endpoints.ts';
import { clearResolverMemo } from './resolver-memo.ts';
import { requestHeaders } from './sign.ts';
import {
  CHALLENGE_HEADER,
  challengeAnswer,
  needsVerify,
  VERIFY_BACKOFF_MS,
  VERIFY_EVERY_MS,
} from './verify.ts';
import { ALL_TYPES, seedEndpoint } from './webhooks-test-fixtures.ts';

let api: Api;
let net: Net;
let orgId: string;
let admin: Record<string, string>;
const SECRET = 'whsec_test';

beforeAll(async () => {
  api = await setupApi();
  net = stubNet();
  orgId = api.rig.orgId;
});
afterAll(() => net.restore());
beforeEach(async () => {
  await wipe(api.rig);
  admin = await api.member(['org_admin']);
  net.calls.length = 0;
  net.dns = {};
  clearResolverMemo();
  api.resetLimits();
});

const isChallenge = (c: Call) => c.headers['x-passbook-event-type'] === 'webhook.verify';
const challengeOf = (c: Call) => (JSON.parse(c.body) as { challenge: string }).challenge;

/** A receiver that holds `secret` and answers a challenge with its HMAC. */
const receiver = (secret: string) => async (c: Call) =>
  isChallenge(c)
    ? new Response('ok', {
        status: 200,
        headers: { [CHALLENGE_HEADER]: await challengeAnswer(secret, challengeOf(c)) },
      })
    : new Response('ok', { status: 200 });

const verifiedAt = async (id: string) =>
  (
    await first<{ v: number | null }>(
      api.rig.db,
      'SELECT verified_at AS v FROM webhook_endpoints WHERE id = ?',
      [id],
    )
  )?.v ?? null;

async function endpoint(verified: number | null = null) {
  return endpointWithSecret(api.rig, {
    orgId,
    eventTypes: ALL_TYPES,
    verifiedAt: verified,
    secret: SECRET,
  });
}

describe('POST /{id}/verify', () => {
  it('stamps verified_at when the receiver answers with the HMAC of the secret', async () => {
    const id = await endpoint();
    net.respond = receiver(SECRET);
    const res = await api.call('POST', `${BASE}/${id}/verify`, undefined, admin);
    expect(res.json).toEqual({ verified: true, reason: null });
    expect(await verifiedAt(id)).toBe(api.rig.kit.clock.now());
    expect(net.calls.filter(isChallenge)).toHaveLength(1);
  });

  it('accepts the rotating secret', async () => {
    const id = await endpoint();
    await seedSecret(api.rig, { endpointId: id, value: 'whsec_old', expiresAt: 4_102_444_800_000 });
    net.respond = receiver('whsec_old');
    expect((await api.call('POST', `${BASE}/${id}/verify`, undefined, admin)).json.verified).toBe(
      true,
    );
  });

  it('refuses a bare 2xx, a wrong HMAC, a missing header, a non-2xx answer and a redirect', async () => {
    const id = await endpoint();
    const cases: [(c: Call) => Response | Promise<Response>, string][] = [
      [() => new Response('ok'), 'BAD_RESPONSE'],
      [receiver('whsec_other'), 'BAD_RESPONSE'],
      [
        (c) =>
          new Response(c.body, { status: 200, headers: { [CHALLENGE_HEADER]: challengeOf(c) } }),
        'BAD_RESPONSE',
      ],
      [() => new Response('no', { status: 500 }), 'BAD_STATUS'],
      [
        () =>
          new Response('moved', {
            status: 302,
            headers: { location: 'https://evil.example.net/' },
          }),
        'UNREACHABLE',
      ],
    ];
    for (const [respond, reason] of cases) {
      net.respond = respond;
      const res = await api.call('POST', `${BASE}/${id}/verify`, undefined, admin);
      expect(res.json).toEqual({ verified: false, reason });
    }
    expect(await verifiedAt(id)).toBeNull();
    expect(net.calls.every((c) => c.url.startsWith('https://hooks.example.com/'))).toBe(true);
  });

  it('is a 404 for an endpoint that is not this tenant, and sends nothing', async () => {
    const foreign = await seedEndpoint(api.rig.db, {
      orgId: await api.otherOrg(),
      verifiedAt: null,
    });
    const res = await api.call('POST', `${BASE}/${foreign}/verify`, undefined, admin);
    expect(res.status).toBe(404);
    expect(
      (await api.call('POST', `${BASE}/no-such-endpoint/verify`, undefined, admin)).status,
    ).toBe(404);
    expect(net.calls).toHaveLength(0);
  });

  it('is a conflict, not a receiver failure, when the endpoint has no secret', async () => {
    const id = await seedEndpoint(api.rig.db, { orgId, verifiedAt: null });
    const res = await api.call('POST', `${BASE}/${id}/verify`, undefined, admin);
    expect([res.status, res.json.code]).toEqual([409, 'SECRET_UNAVAILABLE']);
    expect(net.calls).toHaveLength(0);
  });

  it('does not stamp a URL that changed while the old one was challenged', async () => {
    const id = await endpoint();
    net.respond = async (c) => {
      await run(api.rig.db, 'UPDATE webhook_endpoints SET url = ? WHERE id = ?', [
        'https://hooks.example.com/moved',
        id,
      ]);
      return receiver(SECRET)(c);
    };
    const res = await api.call('POST', `${BASE}/${id}/verify`, undefined, admin);
    expect(res.json).toEqual({ verified: false, reason: 'URL_CHANGED' });
    expect(await verifiedAt(id)).toBeNull();
  });
});

describe('SDK verifyChallenge', () => {
  const body = JSON.stringify({ type: 'webhook.verify', challenge: 'chal123' });
  const headers = {
    'x-passbook-timestamp': '1780000000',
    'x-passbook-signature': 'v1=96b93bbcf95ad84e780aee53af4d043267b9de49378e32432f9c07e95c57667b',
  };
  const at = { now: 1_780_000_000 };

  it('answers what the server expects, and refuses a bad signature or a plain event', async () => {
    expect(await verifyChallenge(body, headers, SECRET, at)).toBe(
      await challengeAnswer(SECRET, 'chal123'),
    );
    expect(await verifyChallenge(body, headers, SECRET, at)).toBe(
      'v1=743bfe67157b57a6fb3c92302fa36012fda2906144972a37bf85da104e30ef0b',
    );
    await expect(verifyChallenge(body, headers, 'whsec_other', at)).rejects.toThrow(
      /does not match/,
    );
    const event = JSON.stringify({ type: 'pass.issued' });
    const signed = await requestHeaders({
      eventId: 'e1',
      eventType: 'pass.issued',
      secrets: [SECRET],
      nowMs: 1_780_000_000_000,
      body: event,
    });
    await expect(verifyChallenge(event, signed, SECRET, at)).rejects.toThrow(
      /not a webhook.verify/,
    );
  });
});

describe('needsVerify', () => {
  const base = { target: 'url', ownerConnectionId: null, verifiedAt: null } as EndpointRow;
  it('exempts capture endpoints and endpoints a connection owns, and nothing else', () => {
    expect(needsVerify(base, 10)).toBe(true);
    expect(needsVerify({ ...base, target: 'capture' }, 10)).toBe(false);
    expect(needsVerify({ ...base, ownerConnectionId: 'conn-1' }, 10)).toBe(false);
    expect(needsVerify({ ...base, verifiedAt: 10 }, 20)).toBe(false);
  });
});

describe('endpoint changes', () => {
  it('a new endpoint is unverified; a URL change clears it and a name change keeps it', async () => {
    const created = (await api.call('POST', BASE, { orgId, ...GOOD }, admin)).json.endpoint;
    expect(created.verifiedAt).toBeNull();
    const id = created.id as string;
    await run(api.rig.db, 'UPDATE webhook_endpoints SET verified_at = 5 WHERE id = ?', [id]);
    const renamed = await api.call('PATCH', `${BASE}/${id}`, { description: 'Gate' }, admin);
    expect(renamed.json.verifiedAt).toBe(5);
    const moved = await api.call(
      'PATCH',
      `${BASE}/${id}`,
      { url: 'https://hooks.example.com/new/zzzz' },
      admin,
    );
    expect(moved.json.verifiedAt).toBeNull();
  });
});

describe('delivery', () => {
  async function setup(verified: number | null, failedAt: number | null = null) {
    const id = await endpoint(verified);
    await run(api.rig.db, 'UPDATE webhook_endpoints SET verify_failed_at = ? WHERE id = ?', [
      failedAt,
      id,
    ]);
    await api.rig.kit.pass();
    return id;
  }

  it('holds the event as UNVERIFIED while only the challenge reaches the URL', async () => {
    const id = await setup(null);
    net.respond = () => new Response('ok');
    await deliverNow(api.rig, id);
    expect(net.calls).toHaveLength(1);
    expect(net.calls.every(isChallenge)).toBe(true);
    const d = await deliveryOf(api.rig.db, id);
    expect(d).toMatchObject({ state: 'pending', last_error: 'UNVERIFIED' });
    expect(await verifiedAt(id)).toBeNull();
  });

  it('holds the event and sends nothing when the endpoint has no secret', async () => {
    const id = await seedEndpoint(api.rig.db, { orgId, eventTypes: ALL_TYPES, verifiedAt: null });
    await api.rig.kit.pass();
    await deliverNow(api.rig, id);
    expect(net.calls).toHaveLength(0);
    expect((await deliveryOf(api.rig.db, id))?.state).toBe('pending');
  });

  it('counts an unanswered challenge as an endpoint failure, so a dead receiver is disabled', async () => {
    const id = await setup(null);
    net.respond = () => new Response('ok');
    await deliverNow(api.rig, id);
    expect((await endpointOf(api.rig.db, id))?.consecutive_failures).toBe(1);
  });

  it('does not challenge again within the hour', async () => {
    const now = api.rig.kit.clock.now();
    const id = await setup(null, now - VERIFY_BACKOFF_MS / 2);
    await deliverNow(api.rig, id);
    expect(net.calls).toHaveLength(0);
    expect((await deliveryOf(api.rig.db, id))?.last_error).toBe('UNVERIFIED');
  });

  it('delivers once the receiver answers the challenge', async () => {
    const id = await setup(null);
    net.respond = receiver(SECRET);
    await deliverNow(api.rig, id);
    expect(net.calls.map(isChallenge)).toEqual([true, false]);
    expect((await deliveryOf(api.rig.db, id))?.state).toBe('delivered');
    expect(await verifiedAt(id)).toBe(api.rig.kit.clock.now());
  });

  it('sends without a challenge while verified, and re-challenges after 90 days', async () => {
    const now = api.rig.kit.clock.now();
    const fresh = await setup(now - 1000);
    await deliverNow(api.rig, fresh);
    expect(net.calls.some(isChallenge)).toBe(false);
    expect((await deliveryOf(api.rig.db, fresh))?.state).toBe('delivered');
    await wipe(api.rig);
    net.calls.length = 0;
    const stale = await setup(now - VERIFY_EVERY_MS - 1000);
    net.respond = () => new Response('ok');
    await deliverNow(api.rig, stale);
    expect(net.calls.filter(isChallenge)).toHaveLength(1);
    expect((await deliveryOf(api.rig.db, stale))?.last_error).toBe('UNVERIFIED');
  });
});
