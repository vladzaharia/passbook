import { describe, expect, it } from 'vitest';
import { makeScanStaff, makeSession, makeUser } from '../../../../test/helpers/index.ts';
import type {
  SignedUnit,
  UnitClose,
  UnitReceipt,
} from '../../../shared/contracts/scan-unit-allocation.ts';
import {
  unitCloseInput,
  unitEventInput,
  unitSignature,
  verifyUnitLease,
} from '../../../shared/scan-unit-signature.ts';
import { first, run } from '../../platform/db.ts';
import { toBase64Url } from '../../platform/ids.ts';
import { resolveSession } from '../auth/sessions.ts';
import { tenantAuthorityOf } from '../passes/http.ts';
import { occurrence } from '../scan/admission-units-test-fixture.ts';
import { provisionTagSeal } from '../scan/tag-import-seal.ts';
import { grantScanMembership, key } from '../scan/test-kit.ts';

async function fixture() {
  const { kit, db, entry, event, pass, totals } = await occurrence(1, 1, true);
  const { ctx } = kit;
  const user = await makeUser(kit.fx);
  await grantScanMembership(kit.fx, kit.org.id, user.id, ['org_admin']);
  const token = await makeSession(kit.fx, {
    userId: user.id,
    roles: ['user'],
    amr: 'oidc',
    authTime: ctx.clock.now(),
  });
  const session = await resolveSession(kit.env, kit.clock, token.cookieValue);
  if (!session) throw new Error('Missing issuer session.');
  const admin = await tenantAuthorityOf(
    ctx,
    { ...session, mode: 'test' },
    kit.org.id,
    'org:manage',
  );
  if (admin.kind !== 'session') throw new Error('Missing issuer administrator.');
  const { publicKey } = await provisionTagSeal(ctx, admin, 7, ctx.clock.now() + 3600000, 'roster');
  const userPass = await pass();
  const ticketId = ctx.ids.id();
  await run(
    db,
    `INSERT INTO ticket_reservations(id,org_id,mode,scope_id,pass_id,order_ref,unit_no,state)
    VALUES (?,?,'test',?,?,?,1,'held')`,
    [ticketId, kit.org.id, event.id, userPass.id, ctx.ids.id()],
  );
  const sessionId = ctx.ids.id();
  await run(
    db,
    `INSERT INTO scanning_sessions(id,org_id,mode,name,status,accepts,settings,time_zone,created_at,updated_at)
    SELECT ?,org_id,mode,name,'active',?,settings,time_zone,created_at,updated_at FROM scanners WHERE id=?`,
    [sessionId, JSON.stringify({ eventId: event.id }), entry.id],
  );
  const bind = async (scannerId: string, headers: Record<string, string>) => {
    await run(
      db,
      `INSERT INTO scanning_devices(scanner_id,session_id,org_id,mode,surface,effective_surface,overrides)
      SELECT id,?,org_id,mode,'phone','phone','{}' FROM scanners WHERE id=?`,
      [sessionId, scannerId],
    );
    const staff = await makeScanStaff(kit.fx, {
      orgId: kit.org.id,
      role: 'manager',
      pin: scannerId === entry.id ? '246810' : '357902',
    });
    expect((await kit.post(headers, '/staff', { staffId: staff.id, pin: staff.pin })).status).toBe(
      200,
    );
  };
  await bind(entry.id, entry.headers);
  const second = await kit.scanner({
    eventId: event.id,
    mode: 'test',
    settings: { staffSignIn: true, direction: 'in' },
  });
  await bind(second.id, second.headers);
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, [
    'sign',
    'verify',
  ]);
  if (!('privateKey' in pair)) throw new Error('Missing reader key.');
  const exported = await crypto.subtle.exportKey('raw', pair.publicKey);
  if (!(exported instanceof ArrayBuffer)) throw new Error('Missing reader public key.');
  const readerKey = toBase64Url(new Uint8Array(exported));
  const request = {
    idempotencyKey: key(),
    ticketId,
    readerKey,
    expiresAt: ctx.clock.now() + 60_000,
  };
  const reserve = (headers = entry.headers, body = request) =>
    kit.post(headers, '/unit-allocations', body);
  const sessionView = (await (await kit.get(entry.headers, '/session')).json()) as {
    unitAuthority?: unknown;
  };
  expect(sessionView.unitAuthority).toMatchObject({
    scannerId: entry.id,
    scopeId: event.id,
    issuerKey: publicKey,
  });
  const response = await reserve();
  expect(response.status, JSON.stringify(await response.clone().json())).toBe(200);
  const lease = await response.json<SignedUnit>();
  expect(await verifyUnitLease(lease, publicKey)).toBe(true);
  const close = async (spent: boolean) => {
    const { manifest: m } = lease;
    const body = {
      allocationId: m.id,
      generation: m.generation,
      sequence: 1 as const,
      operationKey: key(),
      at: ctx.clock.now(),
      unitDigest: m.unitDigest,
    };
    const receipt: UnitReceipt | null = spent
      ? { ...body, signature: await unitSignature(pair.privateKey, unitEventInput(body)) }
      : null;
    const frozen = {
      allocationId: m.id,
      generation: m.generation,
      sequence: spent ? (1 as const) : (0 as const),
      frozenAt: ctx.clock.now(),
      receipt,
    };
    return { ...frozen, signature: await unitSignature(pair.privateKey, unitCloseInput(frozen)) };
  };
  const settle = (value: UnitClose, headers = entry.headers) =>
    kit.post(headers, '/unit-allocations/close', value);
  const cloud = () =>
    kit.post(second.headers, '/actions', {
      input: { passId: userPass.id, method: 'manual' },
      idempotencyKey: key(),
      actionId: 'check_in',
      clientTs: ctx.clock.now(),
    });
  return { kit, ctx, db, request, entry, second, lease, reserve, close, settle, cloud, totals };
}

describe('exclusive venue authority', () => {
  it('keeps a rival gate out and converts one delegated place exactly once', async () => {
    const f = await fixture();
    expect((await f.reserve(f.second.headers)).status).toBe(409);
    expect((await f.cloud()).status).toBe(409);
    expect(await (await f.reserve()).json()).toEqual(f.lease);
    const closed = await f.close(true);
    expect((await f.settle(closed, f.second.headers)).status).toBe(409);
    expect((await f.settle({ ...closed, signature: '0'.repeat(128) })).status).toBe(409);
    expect(await (await f.settle(closed)).json()).toEqual({
      id: f.lease.manifest.id,
      spent: true,
      replay: false,
    });
    expect(await (await f.settle(closed)).json()).toEqual({
      id: f.lease.manifest.id,
      spent: true,
      replay: true,
    });
    expect((await f.settle(await f.close(false))).status).toBe(409);
    expect((await f.cloud()).status).toBe(409);
    expect(
      (await f.reserve(f.second.headers, { ...f.request, idempotencyKey: key() })).status,
    ).toBe(409);
    expect(await f.totals()).toMatchObject([
      { committed: 1, counted: 1 },
      { committed: 1, counted: 1 },
    ]);
    expect(
      await first(
        f.db,
        'SELECT count(*) AS n FROM admission_allocation_receipts WHERE allocation_id=?',
        [f.lease.manifest.id],
      ),
    ).toEqual({ n: 1 });
  });
  it('reconciles a disconnected winning receipt after lease expiry only on its original lane', async () => {
    const f = await fixture();
    const spent = await f.close(true);
    const [rival, cloud] = await Promise.all([
      f.reserve(f.second.headers, { ...f.request, idempotencyKey: key() }),
      f.cloud(),
    ]);
    expect(rival.status).toBe(409);
    expect(cloud.status).toBe(409);
    f.kit.clock.advance(60_000);
    expect((await f.cloud()).status).toBe(409);
    expect((await f.settle({ ...spent, receipt: null })).status).toBe(422);
    expect((await f.settle(spent, f.second.headers)).status).toBe(409);
    expect((await f.cloud()).status).toBe(409);
    const committed = await f.settle(spent);
    expect(await committed.json()).toMatchObject({ spent: true, replay: false });
    expect(await (await f.settle(spent)).json()).toMatchObject({ spent: true, replay: true });
    expect((await f.cloud()).status).toBe(409);
    expect(
      await first(
        f.db,
        'SELECT count(*) AS n FROM admission_allocation_receipts WHERE allocation_id=?',
        [f.lease.manifest.id],
      ),
    ).toEqual({ n: 1 });
  });
  it('does not release on expiry or a gap, and returns an unused ticket only on a signed close', async () => {
    const f = await fixture();
    f.kit.clock.advance(60_000);
    expect((await f.cloud()).status).toBe(409);
    const unused = await f.close(false);
    expect((await f.settle({ ...unused, sequence: 1 })).status).toBe(422);
    expect(
      await first(f.db, 'SELECT state FROM admission_allocations WHERE id=?', [
        f.lease.manifest.id,
      ]),
    ).toEqual({ state: 'active' });
    expect(await (await f.settle(unused)).json()).toMatchObject({ spent: false, replay: false });
    expect(await (await f.cloud()).json()).toMatchObject({ kind: 'ok' });
  });
});
