import { beforeEach, describe, expect, it } from 'vitest';
import { fakeAuth, makeScanStaff, makeUser } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { first, run } from '../../platform/db.ts';
import { setupCodeMatches } from './badge-setup.ts';
import { type BadgeKit, badgeKit } from './badge-storage-test-fixtures.ts';
import { getBadgeSetup } from './repo-badge-setup.ts';
import { grantScanMembership, ORIGIN } from './test-kit.ts';

let b: BadgeKit;
let fake: ReturnType<typeof fakeAuth>;
let app: ReturnType<typeof createApp>;
let staffId: string;
let adminId: string;
let seq = 0;

beforeEach(async () => {
  b = await badgeKit();
  fake = fakeAuth(ORIGIN);
  fake.bindSessions(b.db, b.kit.clock);
  app = createApp({ stores: fake.stores, clock: b.kit.clock });
  staffId = (await makeScanStaff(b.kit.fx, { orgId: b.kit.org.id, role: 'manager' })).id;
  adminId = (await makeUser(b.kit.fx)).id;
  await grantScanMembership(b.kit.fx, b.kit.org.id, adminId);
});

const now = () => b.kit.clock.now();
const session = (userId = adminId) => fake.session({ userId, roles: ['user'], authTime: now() });
const call = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  app.request(
    `${ORIGIN}/api/v1/scan-staff/${path}?orgId=${b.kit.org.id}`,
    {
      method,
      headers: {
        ...session(),
        ...headers,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    b.kit.env,
  );

interface Linked {
  id: string;
  setupCode: string | null;
  setupExpiresAt: number | null;
}
async function link(headers: Record<string, string> = {}) {
  seq += 1;
  const passId = (await b.pass({ holderEmail: `holder${seq}@org.test` })).id;
  const res = await call('POST', `${staffId}/badges`, { passId }, headers);
  return { res, body: (await res.json()) as Linked };
}
const newCode = (id: string, headers: Record<string, string> = {}) =>
  call('POST', `${staffId}/badges/${id}/setup-code`, undefined, headers);
const setupOf = (id: string) => getBadgeSetup(b.db, b.kit.org.id, id);
const matches = async (id: string, code: string) => {
  const s = await setupOf(id);
  if (!s?.hash || s.macVersion === null || s.issuedAt === null) return false;
  return setupCodeMatches(
    b.kit.env,
    { hash: s.hash, macVersion: s.macVersion },
    { orgId: b.kit.org.id, badgeId: id, issuedAt: s.issuedAt, code },
  );
};
const setPin = (hash: string | null) =>
  run(
    b.db,
    'UPDATE scan_staff SET badge_pin_hash = ?, badge_pin_set_at = ?, badge_pin_mac_version = 1, updated_at = ? WHERE id = ?',
    [hash, now(), now(), staffId],
  );

describe('BO3 setup code at link', () => {
  it('shows the code once, stores only a MAC, and bumps no epoch', async () => {
    const { res, body } = await link();
    const before = await b.epoch(staffId);
    expect(res.status).toBe(201);
    expect(body.setupCode).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    expect(body.setupExpiresAt).toBeGreaterThan(now());
    const s = await setupOf(body.id);
    expect(s?.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(s)).not.toContain(body.setupCode?.replace('-', '') ?? '?');
    expect(await matches(body.id, body.setupCode ?? '')).toBe(true);
    expect((await newCode(body.id)).status).toBe(200);
    expect(await b.epoch(staffId)).toEqual(before);
  });

  it('replays with the same key as a null code, and the stored answer holds none', async () => {
    const passId = (await b.pass({ holderEmail: 'replay@org.test' })).id;
    const headers = { 'idempotency-key': 'bo3-link-1' };
    const first1 = (await (
      await call('POST', `${staffId}/badges`, { passId }, headers)
    ).json()) as Linked;
    expect(first1.setupCode).not.toBeNull();
    const again = await call('POST', `${staffId}/badges`, { passId }, headers);
    expect(((await again.json()) as Linked).setupCode).toBeNull();
    const stored = await first<{ n: number }>(
      b.db,
      "SELECT COUNT(*) AS n FROM idempotent_requests WHERE body LIKE '%' || ? || '%'",
      [(first1.setupCode ?? '').replace('-', '')],
    );
    expect(stored?.n ?? 0).toBe(0);
  });
});

describe('BO3 new code', () => {
  it('kills the old code, replays as null, and needs the manage role', async () => {
    const { body } = await link();
    const old = body.setupCode ?? '';
    const headers = { 'idempotency-key': 'bo3-new-1' };
    const res = await newCode(body.id, headers);
    expect(res.status).toBe(200);
    const fresh = (await res.json()) as { setupCode: string | null };
    expect(fresh.setupCode).not.toBe(old);
    expect(await matches(body.id, old)).toBe(false);
    expect(await matches(body.id, fresh.setupCode ?? '')).toBe(true);
    expect(((await (await newCode(body.id, headers)).json()) as Linked).setupCode).toBeNull();
    expect(await matches(body.id, fresh.setupCode ?? '')).toBe(true);

    const operator = (await makeUser(b.kit.fx)).id;
    await grantScanMembership(b.kit.fx, b.kit.org.id, operator, ['pass_operator']);
    const refused = await call('POST', `${staffId}/badges/${body.id}/setup-code`, undefined, {
      ...session(operator),
    });
    expect(refused.status).toBe(403);
  });

  it('refuses when a PIN is set, and for an unknown or ended link', async () => {
    const { body } = await link();
    await setPin('h');
    const res = await newCode(body.id);
    expect(res.status).toBe(409);
    expect(((await res.json()) as { code: string }).code).toBe('BADGE_PIN_ALREADY_SET');
    await setPin(null);
    expect((await newCode('nope')).status).toBe(404);
    await call('DELETE', `${staffId}/badges/${body.id}`);
    expect((await newCode(body.id)).status).toBe(404);
  });
});

describe('BO3 clearing', () => {
  it('an ended link clears its code, and a code cannot be set on it', async () => {
    const { body } = await link();
    await call('DELETE', `${staffId}/badges/${body.id}`);
    expect((await setupOf(body.id))?.hash).toBeNull();
    await expect(
      run(
        b.db,
        'UPDATE scan_staff_badges SET setup_code_hash = ?, setup_mac_version = 1, setup_issued_at = ?, setup_expires_at = ? WHERE id = ?',
        ['x', now(), now() + 1, body.id],
      ),
    ).rejects.toThrow(/badge_ended|badge_setup_shape/);
  });

  it('a PIN change clears every code and stamps badge_pin_changed_at', async () => {
    const one = (await link()).body;
    await setPin('h');
    expect((await setupOf(one.id))?.hash).toBeNull();
    const stamp = await first<{ badge_pin_changed_at: number }>(
      b.db,
      'SELECT badge_pin_changed_at FROM scan_staff WHERE id = ?',
      [staffId],
    );
    expect(stamp?.badge_pin_changed_at).toBeGreaterThanOrEqual(now());
  });

  it('a reset clears codes; with a badge id it issues a fresh one dated after the change', async () => {
    const { body } = await link();
    await setPin('h');
    const plain = await call('POST', `${staffId}/badge-pin/reset`);
    expect(await plain.json()).toMatchObject({ badgePinSet: false });
    expect((await setupOf(body.id))?.hash).toBeNull();

    await setPin('h2');
    const res = await call('POST', `${staffId}/badge-pin/reset`, { badgeId: body.id });
    expect(res.status).toBe(200);
    const out = (await res.json()) as { badgePinSet: boolean; setup: { setupCode: string } };
    expect(out.badgePinSet).toBe(false);
    expect(await matches(body.id, out.setup.setupCode)).toBe(true);
    const changed = await first<{ at: number }>(
      b.db,
      'SELECT badge_pin_changed_at AS at FROM scan_staff WHERE id = ?',
      [staffId],
    );
    expect((await setupOf(body.id))?.issuedAt).toBeGreaterThan(changed?.at ?? Infinity);
  });

  it('a code seen before a PIN change is dead after it', async () => {
    const { body } = await link();
    const seen = body.setupCode ?? '';
    const s = await setupOf(body.id);
    await setPin('h');
    await setPin(null);
    expect((await setupOf(body.id))?.hash).toBeNull();
    expect(
      await setupCodeMatches(
        b.kit.env,
        { hash: s?.hash ?? '', macVersion: s?.macVersion ?? 1 },
        { orgId: b.kit.org.id, badgeId: body.id, issuedAt: (s?.issuedAt ?? 0) + 1, code: seen },
      ),
    ).toBe(false);
  });
});
