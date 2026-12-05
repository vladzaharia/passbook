import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import {
  makeOrg,
  makeScanner,
  makeScanStaff,
  makeUser,
} from '../../../../test/helpers/factories.ts';
import { all, first, run } from '../../platform/db.ts';
import { ACTION } from './action-approval-budget-fixture.ts';
import { HISTORY, kioskBody, typeSwitchFixture } from './device-type-switch-test-fixtures.ts';
import { resetGuardCache } from './guard-cache.ts';

const t = typeSwitchFixture();
const { fx, switchTo, deviceAs, bindStaff, stored, path } = t;
const db = () => fx.kit.env.DB;
beforeAll(async () => {
  await t.setup('Effects');
  await t.setPlan('enterprise');
});
beforeEach(resetGuardCache);

let seq = 0;
async function modeOf(scannerId: string) {
  return (
    await first<{ mode: string }>(db(), 'SELECT mode FROM scanners WHERE id = ?', [scannerId])
  )?.mode;
}
/** A help request raised by `requester`, optionally claimed by a staff member on `claimer`. */
async function help(
  requester: string,
  state: 'open' | 'claimed' | 'approved',
  claim?: { scannerId: string; staffId: string },
): Promise<string> {
  const id = `help-${++seq}`;
  const now = fx.kit.clock.now();
  await run(
    db(),
    `INSERT INTO scan_help_requests (id, org_id, mode, session_id, requester_scanner_id, kind, topic, needs, state,
       raised_at, expires_at, idempotency_key, claimed_by_staff_id, claimed_by_scanner_id, claimed_at)
     VALUES (?, ?, ?, ?, ?, 'help', 'scanner_help', 'desk', ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      fx.kit.org.id,
      await modeOf(requester),
      t.sessionId,
      requester,
      state,
      now,
      now + 600_000,
      id,
      claim?.staffId ?? null,
      claim?.scannerId ?? null,
      claim ? now : null,
    ],
  );
  return id;
}
const helpRow = (id: string) =>
  first<{ state: string; resolved_by: string | null; claimed_by_scanner_id: string | null }>(
    db(),
    'SELECT state, resolved_by, claimed_by_scanner_id FROM scan_help_requests WHERE id = ?',
    [id],
  );
async function subscribe(scannerId: string, staffId: string) {
  await run(
    db(),
    `INSERT INTO scan_push_subscriptions (id, org_id, mode, scanner_id, staff_id, kek_version, iv, wrapped_dek, ciphertext, created_at)
     VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`,
    [
      `push-${++seq}`,
      fx.kit.org.id,
      await modeOf(scannerId),
      scannerId,
      staffId,
      new Uint8Array(4),
      new Uint8Array(4),
      new Uint8Array(4),
      fx.kit.clock.now(),
    ],
  );
}
const subscriptions = async (scannerId: string) =>
  (
    await first<{ n: number }>(
      db(),
      'SELECT COUNT(*) n FROM scan_push_subscriptions WHERE scanner_id = ?',
      [scannerId],
    )
  )?.n ?? 0;
async function handle(scannerId: string, usedAt: number | null): Promise<string> {
  const template = await fx.kit.scanTemplate('Handle', { actions: [ACTION] });
  const pass = await fx.kit.scanPass(template);
  const token = `handle-${++seq}`;
  const now = fx.kit.clock.now();
  await run(
    db(),
    `INSERT INTO scan_kiosk_handles (token_hash, org_id, mode, scanner_id, pass_id, purpose, created_at, expires_at, used_at)
     VALUES (?, ?, ?, ?, ?, 'find', ?, ?, ?)`,
    [token, fx.kit.org.id, await modeOf(scannerId), scannerId, pass.id, now, now + 600_000, usedAt],
  );
  return token;
}
const expiryOf = async (token: string) =>
  (
    await first<{ expires_at: number }>(
      db(),
      'SELECT expires_at FROM scan_kiosk_handles WHERE token_hash = ?',
      [token],
    )
  )?.expires_at;
const epochs = (id: string) =>
  first<{ config_epoch: number; credential_epoch: number }>(
    db(),
    'SELECT config_epoch, credential_epoch FROM scanners WHERE id = ?',
    [id],
  );
const historyRow = (over: Record<string, unknown> = {}) => ({
  id: `chg-${++seq}`,
  org_id: fx.kit.org.id,
  mode: 'live',
  session_id: t.sessionId,
  from_type: 'scanner',
  to_type: 'kiosk',
  ...over,
});
async function insertHistory(scannerId: string, row: ReturnType<typeof historyRow>) {
  await run(
    db(),
    `INSERT INTO ${HISTORY} (id, org_id, mode, scanner_id, session_id, from_type, to_type, epoch_before, at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`,
    [
      row.id,
      row.org_id,
      row.mode,
      scannerId,
      row.session_id,
      row.from_type,
      row.to_type,
      fx.kit.clock.now(),
    ],
  );
}

describe('what a switch ends', () => {
  it('expires the kiosk handles that are not used, and leaves a used one', async () => {
    const id = await deviceAs('kiosk', 'handles');
    const open = await handle(id, null);
    const used = await handle(id, fx.kit.clock.now() - 1000);
    const usedBefore = await expiryOf(used);
    expect((await switchTo(id, 'scanner')).status).toBe(200);
    expect(await expiryOf(open)).toBeLessThanOrEqual(fx.kit.clock.now());
    expect(await expiryOf(used)).toBe(usedBefore);
  });

  it('cancels the help the device raised, in every open state', async () => {
    const id = await deviceAs('kiosk', 'own-help');
    const ids = [await help(id, 'open'), await help(id, 'approved')];
    const staff = await makeScanStaff(fx.kit.fx, {
      orgId: fx.kit.org.id,
      role: 'desk',
      pin: '739204',
    });
    ids.push(await help(id, 'claimed', { scannerId: id, staffId: staff.id }));
    expect((await switchTo(id, 'scanner')).status).toBe(200);
    for (const helpId of ids)
      expect(await helpRow(helpId), helpId).toMatchObject({
        state: 'cancelled',
        resolved_by: 'admin',
      });
  });

  it('puts help it had claimed back in the queue when its class changes, not between Scanner and Operator', async () => {
    const id = await deviceAs('scanner', 'claimer');
    const other = await deviceAs('scanner', 'asker');
    const staff = await makeScanStaff(fx.kit.fx, {
      orgId: fx.kit.org.id,
      role: 'desk',
      pin: '739204',
    });
    const claimed = await help(other, 'claimed', { scannerId: id, staffId: staff.id });
    expect((await switchTo(id, 'operator')).status).toBe(200);
    expect(await helpRow(claimed)).toMatchObject({ state: 'claimed', claimed_by_scanner_id: id });
    expect((await switchTo(id, 'kiosk')).status).toBe(200);
    expect(await helpRow(claimed)).toMatchObject({ state: 'open', claimed_by_scanner_id: null });
  });

  it('deletes push subscriptions when its class changes, not between Scanner and Operator', async () => {
    const id = await deviceAs('scanner', 'push');
    await subscribe(id, await bindStaff(id));
    expect((await switchTo(id, 'operator')).status).toBe(200);
    expect(await subscriptions(id)).toBe(1);
    expect((await switchTo(id, 'customer')).status).toBe(200);
    expect(await subscriptions(id)).toBe(0);
  });

  it('moves config_epoch and leaves credential_epoch, so a paired device stays paired', async () => {
    const id = await deviceAs('scanner', 'epochs');
    const before = await epochs(id);
    expect((await switchTo(id, 'operator')).status).toBe(200);
    const after = await epochs(id);
    expect(after?.config_epoch).toBeGreaterThan(before?.config_epoch ?? 0);
    expect(after?.credential_epoch).toBe(before?.credential_epoch);
  });

  it('clears the staff-link person when a device leaves Scanner', async () => {
    const id = await deviceAs('scanner', 'linked');
    const user = await makeUser(fx.kit.fx);
    const link = () =>
      first<{ staff_user_id: string | null }>(
        db(),
        'SELECT staff_user_id FROM scanning_devices WHERE scanner_id = ?',
        [id],
      );
    await run(db(), 'UPDATE scanning_devices SET staff_user_id = ? WHERE scanner_id = ?', [
      user.id,
      id,
    ]);
    expect((await switchTo(id, 'scanner')).status).toBe(200);
    expect((await link())?.staff_user_id).toBe(user.id);
    expect((await switchTo(id, 'operator')).status).toBe(200);
    expect((await link())?.staff_user_id).toBe(user.id);
    expect((await switchTo(id, 'kiosk')).status).toBe(200);
    expect((await link())?.staff_user_id).toBeNull();
  });

  it('a request on a warm guard cache sees the new type', async () => {
    const made = await fx.device(t.sessionId, 'warm');
    const headers = await fx.pair(made.pairing?.code ?? '');
    const call = (m: string, p: string, body?: unknown) => fx.call(m, p, body, headers);
    expect((await call('POST', '/scan/lookup', { q: 'a' })).status).toBe(200);
    expect((await call('POST', '/scan/lookup', { q: 'a' })).status).toBe(200);
    await expectProblem(await call('GET', '/scan/kiosk/config'), 403, 'KIOSK_ONLY');
    expect((await switchTo(made.id, 'kiosk')).status).toBe(200);
    expect((await call('GET', '/scan/kiosk/config')).status).toBe(200);
    expect((await call('POST', '/scan/lookup', { q: 'a' })).status).not.toBe(200);
  });
});

describe('the history table refuses a row of another tenant', () => {
  it('a row whose org is not the scanner’s aborts', async () => {
    const id = await deviceAs('scanner', 'tenant');
    const other = await makeOrg(fx.kit.fx);
    await expect(insertHistory(id, historyRow({ org_id: other.id }))).rejects.toThrow(
      /scanner_type_change_tenant/,
    );
  });

  it('a row of another mode aborts', async () => {
    const id = await deviceAs('scanner', 'tenant-mode');
    await expect(insertHistory(id, historyRow({ mode: 'test' }))).rejects.toThrow(
      /scanner_type_change_tenant/,
    );
  });

  it('a Live row of a developer org holds no Live data', async () => {
    const dev = await makeOrg(fx.kit.fx, { kind: 'developer' });
    const id = await deviceAs('scanner', 'dev');
    await expect(insertHistory(id, historyRow({ org_id: dev.id }))).rejects.toThrow(
      /a developer org holds no Live data/,
    );
  });
});

describe('who may switch a type', () => {
  it('a device of another org is not found and keeps its type', async () => {
    const id = await deviceAs('scanner', 'mine');
    const other = await makeOrg(fx.kit.fx);
    const foreign = await makeScanner(fx.kit.fx, { orgId: other.id });
    const res = await fx.call('POST', `${path(foreign.id)}/type`, {
      type: 'operator',
      revision: 1,
    });
    await expectProblem(res, 404, 'SCANNING_DEVICE_NOT_FOUND');
    expect(
      (
        await first<{ device_role: string }>(
          db(),
          'SELECT device_role FROM scanners WHERE id = ?',
          [foreign.id],
        )
      )?.device_role,
    ).toBe('scan');
    expect((await stored(id))?.device_role).toBe('scan');
  });

  it('a user without scanning:manage is refused and nothing changes', async () => {
    const id = await deviceAs('scanner', 'no-manage');
    const res = await switchTo(id, 'operator', {}, fx.userHeaders);
    expect(res.status).toBe(404);
    expect((await stored(id))?.surface).toBe('phone');
  });

  it.each([
    ['none', null],
    ['stale', 1],
  ])('a sign-in with %s step-up is refused and nothing changes', async (_name, authTime) => {
    const id = await deviceAs('scanner', `step-up-${_name}`);
    const headers = fx.fake.session({
      userId: 'admin-1',
      roles: ['admin', 'user'],
      authTime: authTime === null ? null : fx.kit.clock.now() - 3_600_000,
    });
    const res = await switchTo(id, 'operator', {}, headers);
    await expectProblem(res, 403, 'STEP_UP_REQUIRED');
    expect((await stored(id))?.surface).toBe('phone');
  });

  it('an API key of the org with scanning:write and scanning:manage switches, with no admin name', async () => {
    const id = await deviceAs('scanner', 'key');
    fx.fake.bindApiKeys(fx.kit.env, fx.kit.clock);
    const key = fx.fake.apiKey({
      orgId: fx.kit.org.id,
      scopes: ['scanning:write', 'scanning:manage'] as never,
      mode: 'live',
    });
    const res = await switchTo(id, 'operator', {}, key);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(((await res.json()) as { adminName: string | null }).adminName).toBeNull();
    const row = await all<{ actor_user_id: string | null }>(
      db(),
      `SELECT actor_user_id FROM ${HISTORY} WHERE scanner_id = ?`,
      [id],
    );
    expect(row.at(-1)?.actor_user_id).toBeNull();
  });
});

describe('what a type cannot become', () => {
  it('a terminal is a Scanner or an Operator only', async () => {
    const id = await deviceAs('scanner', 'terminal');
    await run(db(), "UPDATE scanners SET kind = 'terminal' WHERE id = ?", [id]);
    for (const type of ['customer', 'kiosk'] as const)
      await expectProblem(await switchTo(id, type), 422, 'DEVICE_TYPE_UNSUPPORTED');
    expect((await stored(id))?.device_role).toBe('scan');
    expect((await switchTo(id, 'operator')).status).toBe(200);
  });

  it('a personal device stays a Scanner or an Operator', async () => {
    const id = await deviceAs('scanner', 'personal');
    await run(db(), "UPDATE scanners SET ownership = 'personal' WHERE id = ?", [id]);
    for (const type of ['customer', 'kiosk'] as const)
      await expectProblem(await switchTo(id, type), 422, 'DEVICE_TYPE_UNSUPPORTED');
    expect((await stored(id))?.device_role).toBe('scan');
    expect((await switchTo(id, 'operator')).status).toBe(200);
  });

  it('a Customer screen of the display kind becomes a Kiosk without an error', async () => {
    const made = await fx.device(t.sessionId, 'display-kind', 'customer');
    const res = await switchTo(made.id, 'kiosk');
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await stored(made.id))?.device_role).toBe('kiosk');
  });
});

describe('the walk-in gate', () => {
  it('a Kiosk with the walk-in entry needs scanning.kioskWalkIn', async () => {
    const id = await deviceAs('scanner', 'walk-in');
    await t.setPlan('standard');
    const walkIn = { ...kioskBody, entries: { ...kioskBody.entries, walkIn: true } };
    const refused = await switchTo(id, 'kiosk', { kiosk: walkIn });
    await expectProblem(refused, 403, 'FEATURE_NOT_INCLUDED');
    expect((await stored(id))?.device_role).toBe('scan');
    expect((await switchTo(id, 'kiosk')).status).toBe(200);
    await t.setPlan('enterprise');
  });
});
