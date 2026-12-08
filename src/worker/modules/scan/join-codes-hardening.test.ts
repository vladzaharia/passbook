import { describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { JOIN_CODES_PER_DOOR } from './join-code.ts';
import { type StaffLinkKit, setupStaffLinkKit } from './staff-link-test-fixtures.ts';

const PHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/605.1 Version/17 Mobile';
let ipN = 1;
const device = () => ({
  'sec-fetch-site': 'same-origin',
  'user-agent': PHONE,
  'cf-connecting-ip': `192.0.2.${ipN++}`,
});
const doorPath = (k: StaffLinkKit) => `/scanning-sessions/${k.sessionId}/join-codes`;
const mint = (k: StaffLinkKit) => k.call('POST', doorPath(k), k.admin, { family: 'staff' });
const joinWith = async (k: StaffLinkKit) => {
  const made = (await (await mint(k)).json()) as { code: string };
  return k.call('POST', '/scan/pair', device(), { joinCode: made.code });
};
/** The Console pair sheet's call: an unpaired Scanner row with a live pairing code. */
const pairSheetRow = async (k: StaffLinkKit) => {
  const res = await k.call('POST', `/scanning-sessions/${k.sessionId}/devices`, k.admin, {
    name: 'Spare',
  });
  expect(res.status).toBe(201);
  const body = (await res.json()) as { id: string; pairing: { code: string } };
  return { id: body.id, code: body.pairing.code };
};
const atLimit = async (k: StaffLinkKit) => {
  const n = await first<{ n: number }>(
    k.kit.env.DB,
    'SELECT COUNT(*) AS n FROM scanners WHERE org_id = ? AND revoked_at IS NULL',
    [k.kit.org.id],
  );
  await run(
    k.kit.env.DB,
    `INSERT OR REPLACE INTO org_entitlement_overrides (org_id, key, value, expires_at, updated_at)
     VALUES (?, 'scanning.devices', ?, NULL, 1)`,
    [k.kit.org.id, String(n?.n ?? 0)],
  );
};

describe('a row an admin is pairing', () => {
  it('is never taken by a join, and its code still pairs', async () => {
    const k = await setupStaffLinkKit();
    const row = await pairSheetRow(k);
    await atLimit(k);
    const before = await first(k.kit.env.DB, 'SELECT * FROM scanners WHERE id = ?', [row.id]);
    const res = await joinWith(k);
    expect(res.status).toBe(403);
    expect(await first(k.kit.env.DB, 'SELECT * FROM scanners WHERE id = ?', [row.id])).toEqual(
      before,
    );
    const paired = await k.call('POST', '/scan/pair', device(), { code: row.code });
    expect(paired.status).toBe(200);
    expect(((await paired.json()) as { scanner: { id: string } }).scanner.id).toBe(row.id);
  });

  it('is taken once its pairing code has expired', async () => {
    const k = await setupStaffLinkKit();
    const row = await pairSheetRow(k);
    await atLimit(k);
    await run(k.kit.env.DB, 'UPDATE scanners SET pair_expires_at = ? WHERE id = ?', [
      k.kit.clock.now() - 1,
      row.id,
    ]);
    const res = await joinWith(k);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { scanner: { id: string } }).scanner.id).toBe(row.id);
  });
});

describe('a spare row that is claimed', () => {
  it('loses its staff binding and contact marks, the way a fresh pair does', async () => {
    const k = await setupStaffLinkKit();
    const row = await pairSheetRow(k);
    await run(
      k.kit.env.DB,
      `UPDATE scanners SET pair_expires_at = 0, staff_id = ?, staff_since = 5, staff_seen_at = 6,
         staff_auth_epoch = 4, contact_prev_at = 7, online_since = 8 WHERE id = ?`,
      [k.staff.id, row.id],
    );
    await atLimit(k);
    const res = await joinWith(k);
    expect(res.status).toBe(200);
    const after = await first<Record<string, unknown>>(
      k.kit.env.DB,
      `SELECT staff_id, staff_since, staff_seen_at, staff_auth_epoch, contact_prev_at, online_since
       FROM scanners WHERE id = ?`,
      [row.id],
    );
    expect(after).toEqual({
      staff_id: null,
      staff_since: null,
      staff_seen_at: null,
      staff_auth_epoch: 0,
      contact_prev_at: null,
      online_since: null,
    });
  });
});

describe('live codes per door', () => {
  it('refuses the next mint with a stable code, and a revoke or an expiry frees a place', async () => {
    const k = await setupStaffLinkKit();
    const ids: string[] = [];
    for (let i = 0; i < JOIN_CODES_PER_DOOR; i++) {
      const res = await mint(k);
      expect(res.status).toBe(201);
      ids.push(((await res.json()) as { id: string }).id);
    }
    const over = await mint(k);
    expect(over.status).toBe(409);
    expect(((await over.json()) as { code: string }).code).toBe('SCAN_JOIN_CODE_LIMIT');
    expect((await k.call('DELETE', `${doorPath(k)}/${ids[0]}`, k.admin)).status).toBe(204);
    expect((await mint(k)).status).toBe(201);
    expect((await mint(k)).status).toBe(409);
    await run(k.kit.env.DB, 'UPDATE scan_join_codes SET expires_at = 1 WHERE id = ?', [ids[1]]);
    expect((await mint(k)).status).toBe(201);
  });
});

describe('an archived door', () => {
  it('still lets a code be revoked, and refuses a new one', async () => {
    const k = await setupStaffLinkKit();
    const made = (await (await mint(k)).json()) as { id: string };
    await run(
      k.kit.env.DB,
      "UPDATE scanning_sessions SET status = 'ended', archived_at = 1 WHERE id = ?",
      [k.sessionId],
    );
    expect((await mint(k)).status).toBe(409);
    expect((await k.call('DELETE', `${doorPath(k)}/${made.id}`, k.admin)).status).toBe(204);
    const row = await first<{ revoked_at: number | null }>(
      k.kit.env.DB,
      'SELECT revoked_at FROM scan_join_codes WHERE id = ?',
      [made.id],
    );
    expect(row?.revoked_at).not.toBeNull();
  });
});
