import { beforeAll, describe, expect, it } from 'vitest';
import { makeScanner } from '../../../test/helpers/index.ts';
import { bindTag } from '../modules/nfc/tags.ts';
import { retireTag } from '../modules/nfc/tags-admin.ts';
import { tagFixture } from '../modules/nfc/tags-test-fixtures.ts';
import { grantKitMembership } from '../modules/passes/apple-release-test-fixtures.ts';
import type { setupKit } from '../modules/passes/pass-test-fixtures.ts';
import {
  type AppAuth,
  STEP_UP_MS,
  setupAppAuth,
  stateDigest,
} from './app-session-test-fixtures.ts';
import { first } from './db.ts';

// Real rows and valid bodies, one route per group of the step-up class. A stale sign-in is refused by
// the guard and changes no row (each request would change one if it ran); a fresh one takes effect.
// The table in `app-session-step-up-routes.test.ts` covers every route's guard with placeholder ids.

let kit: Awaited<ReturnType<typeof setupKit>>;
let auth: AppAuth;
let nfc: Awaited<ReturnType<typeof tagFixture>>;

beforeAll(async () => {
  nfc = await tagFixture({ releases: true });
  kit = nfc.kit;
  auth = await setupAppAuth(kit);
});

const stale = () => auth.session('app', kit.clock.now() - STEP_UP_MS - 1);
const fresh = () => auth.session('app', kit.clock.now() - 60_000);
const codeOf = async (res: Response) =>
  ((await res.json().catch(() => ({}))) as { code?: string }).code;
const count = async (table: string) =>
  (await first<{ n: number }>(kit.env.DB, `SELECT COUNT(*) AS n FROM ${table}`))?.n ?? 0;

async function refusedStale(method: string, path: string, body: unknown) {
  const headers = await stale();
  const before = await stateDigest(kit.env.DB);
  const res = await auth.callJson(method, path, headers, body);
  await kit.settle();
  expect(res.status).toBe(403);
  expect(await codeOf(res)).toBe('APP_SESSION_STEP_UP');
  expect(await stateDigest(kit.env.DB)).toEqual(before);
}

describe('passes: void', () => {
  it('is refused on a stale sign-in and leaves the pass active', async () => {
    const pass = await kit.pass({});
    await refusedStale('POST', `/api/v1/passes/${pass.id}/void`, {});
    const row = await first<{ status: string }>(
      kit.env.DB,
      'SELECT status FROM passes WHERE id = ?',
      [pass.id],
    );
    expect(row?.status).toBe('active');
  });

  it('voids the pass on a fresh sign-in', async () => {
    const pass = await kit.pass({});
    const res = await auth.callJson('POST', `/api/v1/passes/${pass.id}/void`, await fresh(), {});
    expect(res.status).toBe(200);
    const row = await first<{ status: string }>(
      kit.env.DB,
      'SELECT status FROM passes WHERE id = ?',
      [pass.id],
    );
    expect(row?.status).toBe('voided');
  });
});

describe('scanners: create and pairing', () => {
  const create = () => ({
    orgId: kit.org.id,
    name: 'Gate',
    kind: 'device',
    accepts: { templateIds: [kit.template.id] },
    timeZone: 'America/Los_Angeles',
  });

  it('refuses a create on a stale sign-in and adds no scanner', async () => {
    const before = await count('scanners');
    await refusedStale('POST', '/api/v1/scanners', create());
    expect(await count('scanners')).toBe(before);
  });

  it('creates a scanner and returns its pairing code on a fresh sign-in', async () => {
    const before = await count('scanners');
    const res = await auth.callJson('POST', '/api/v1/scanners', await fresh(), create());
    expect(res.status).toBe(201);
    expect(typeof ((await res.json()) as { pairing: { code: string } }).pairing.code).toBe(
      'string',
    );
    expect(await count('scanners')).toBe(before + 1);
  });

  const pairingOf = (id: string) =>
    first<{ pair_code_hash: string | null; pair_expires_at: number | null; updated_at: number }>(
      kit.env.DB,
      'SELECT pair_code_hash, pair_expires_at, updated_at FROM scanners WHERE id = ?',
      [id],
    );

  it('refuses a pairing code on a stale sign-in and leaves the scanner row as it was', async () => {
    const scanner = await makeScanner(kit.fx, { orgId: kit.org.id });
    const before = await pairingOf(scanner.id);
    await refusedStale('POST', `/api/v1/scanners/${scanner.id}/pairing`, {});
    expect(await pairingOf(scanner.id)).toEqual(before);
  });

  it('issues a pairing code on a fresh sign-in', async () => {
    const scanner = await makeScanner(kit.fx, { orgId: kit.org.id });
    const res = await auth.callJson(
      'POST',
      `/api/v1/scanners/${scanner.id}/pairing`,
      await fresh(),
      {},
    );
    expect(res.status).toBe(200);
    expect(typeof ((await res.json()) as { code: string }).code).toBe('string');
  });
});

describe('scan-staff: create', () => {
  const body = () => ({ orgId: kit.org.id, name: 'Sam', role: 'door' });

  it('refuses a stale sign-in and adds no staff member', async () => {
    const before = await count('scan_staff');
    await refusedStale('POST', '/api/v1/scan-staff', body());
    expect(await count('scan_staff')).toBe(before);
  });

  it('adds the staff member and shows the PIN once on a fresh sign-in', async () => {
    const before = await count('scan_staff');
    const res = await auth.callJson('POST', '/api/v1/scan-staff', await fresh(), body());
    expect(res.status).toBe(201);
    expect(((await res.json()) as { pin: string | null }).pin).toMatch(/^\d{6}$/);
    expect(await count('scan_staff')).toBe(before + 1);
  });
});

describe('scan-staff: reset PIN', () => {
  const pinHashOf = async (id: string) =>
    (
      await first<{ pin_hash: string }>(
        kit.env.DB,
        'SELECT pin_hash FROM scan_staff WHERE id = ?',
        [id],
      )
    )?.pin_hash;
  // A counter, not Math.random(): one name in 300 came out longer than the limit and the create answered 422.
  let seq = 0;
  async function staff() {
    const res = await auth.callJson('POST', '/api/v1/scan-staff', await fresh(), {
      orgId: kit.org.id,
      name: `Reset ${++seq}`,
      role: 'door',
    });
    expect(res.status).toBe(201);
    return ((await res.json()) as { staff: { id: string } }).staff.id;
  }

  it('is refused on a stale sign-in and keeps the PIN', async () => {
    const id = await staff();
    const before = await pinHashOf(id);
    await refusedStale('POST', `/api/v1/scan-staff/${id}/reset-pin?orgId=${kit.org.id}`, {});
    expect(await pinHashOf(id)).toBe(before);
  });

  it('replaces the PIN and shows it once on a fresh sign-in', async () => {
    const id = await staff();
    const before = await pinHashOf(id);
    const res = await auth.callJson(
      'POST',
      `/api/v1/scan-staff/${id}/reset-pin?orgId=${kit.org.id}`,
      await fresh(),
      {},
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as { pin: string }).pin).toMatch(/^\d{6}$/);
    expect(await pinHashOf(id)).not.toBe(before);
  });
});

describe('nfc: restore a retired tag', () => {
  async function retiredTag() {
    const t = await nfc.org();
    await grantKitMembership(kit, t.org.id, auth.userId, ['org_admin']);
    const pass = await nfc.pass(t.org.id);
    const authority = await t.authority();
    const { tag } = await bindTag(kit.ctx, authority, {
      uid: nfc.nextUid(),
      passId: pass.id,
      scope: 'pass',
    });
    await retireTag(kit.ctx, authority, tag.id);
    return tag.id;
  }
  const statusOf = async (id: string) =>
    (await first<{ status: string }>(kit.env.DB, 'SELECT status FROM nfc_tags WHERE id = ?', [id]))
      ?.status;

  it('is refused on a stale sign-in and leaves the tag retired', async () => {
    const id = await retiredTag();
    await refusedStale('POST', `/api/v1/nfc/tags/${id}/restore`, {});
    expect(await statusOf(id)).toBe('retired');
  });

  it('restores the tag on a fresh sign-in', async () => {
    const id = await retiredTag();
    const res = await auth.callJson('POST', `/api/v1/nfc/tags/${id}/restore`, await fresh(), {});
    expect(res.status).toBe(200);
    expect(await statusOf(id)).toBe('active');
  });
});
