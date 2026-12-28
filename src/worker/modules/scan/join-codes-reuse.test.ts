import { describe, expect, it } from 'vitest';
import { all, first, run } from '../../platform/db.ts';
import { type StaffLinkKit, setupStaffLinkKit } from './staff-link-test-fixtures.ts';

const PHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/605.1 Version/17 Mobile';
let ipN = 1;
const device = () => ({
  'sec-fetch-site': 'same-origin',
  'user-agent': PHONE,
  'cf-connecting-ip': `198.51.100.${ipN++}`,
});

const minted = async (k: StaffLinkKit) => {
  const res = await k.call('POST', `/scanning-sessions/${k.sessionId}/join-codes`, k.admin, {
    family: 'staff',
  });
  expect(res.status).toBe(201);
  return ((await res.json()) as { code: string }).code;
};
const join = async (k: StaffLinkKit, code?: string) =>
  k.call('POST', '/scan/pair', device(), { joinCode: code ?? (await minted(k)) });
/** The Console pair sheet's own call: one unpaired Scanner row at the door, its pairing code left to expire. */
const spareRow = async (k: StaffLinkKit, expired = true) => {
  const res = await k.call('POST', `/scanning-sessions/${k.sessionId}/devices`, k.admin, {
    name: 'Spare',
  });
  expect(res.status).toBe(201);
  const id = ((await res.json()) as { id: string }).id;
  if (expired)
    await run(k.kit.env.DB, 'UPDATE scanners SET pair_expires_at = ? WHERE id = ?', [
      k.kit.clock.now() - 1,
      id,
    ]);
  return id;
};
const limit = (k: StaffLinkKit, value: number) =>
  run(
    k.kit.env.DB,
    `INSERT OR REPLACE INTO org_entitlement_overrides (org_id, key, value, expires_at, updated_at)
     VALUES (?, 'scanning.devices', ?, NULL, 1)`,
    [k.kit.org.id, String(value)],
  );
const live = async (k: StaffLinkKit) =>
  (
    await first<{ n: number }>(
      k.kit.env.DB,
      'SELECT COUNT(*) AS n FROM scanners WHERE org_id = ? AND revoked_at IS NULL',
      [k.kit.org.id],
    )
  )?.n;
const idOf = async (res: Response) =>
  ((await res.json()) as { scanner: { id: string } }).scanner.id;

describe('joining onto an unpaired row', () => {
  it('pairs the spare at the plan limit, keeping its name and revoking nothing', async () => {
    const k = await setupStaffLinkKit();
    const spare = await spareRow(k);
    await limit(k, (await live(k)) ?? 0);
    const res = await join(k);
    expect(res.status).toBe(200);
    expect(await idOf(res)).toBe(spare);
    const row = await first<{ name: string; token_hash: string | null; revoked_at: number | null }>(
      k.kit.env.DB,
      'SELECT name, token_hash, revoked_at FROM scanners WHERE id = ?',
      [spare],
    );
    expect(row?.name).toBe('Spare');
    expect(row?.token_hash).not.toBeNull();
    expect(row?.revoked_at).toBeNull();
    expect(await live(k)).toBe(2);
    const audit = await first<{ detail: string }>(
      k.kit.env.DB,
      `SELECT detail FROM audit_log WHERE org_id = ? AND action = 'scan.device.join'`,
      [k.kit.org.id],
    );
    expect(audit?.detail).toContain('"reused":true');
  });

  it('refuses at the limit once no spare is left, and leaves every row as it was', async () => {
    const k = await setupStaffLinkKit();
    await spareRow(k);
    await limit(k, (await live(k)) ?? 0);
    expect((await join(k)).status).toBe(200);
    expect((await join(k)).status).toBe(403);
    expect(await live(k)).toBe(2);
  });

  it('leaves an Operator row and another door unpaired rows alone', async () => {
    const k = await setupStaffLinkKit();
    const operator = await spareRow(k);
    await run(
      k.kit.env.DB,
      "UPDATE scanning_devices SET surface = 'operator' WHERE scanner_id = ?",
      [operator],
    );
    await limit(k, (await live(k)) ?? 0);
    expect((await join(k)).status).toBe(403);
    const row = await first<{ token_hash: string | null }>(
      k.kit.env.DB,
      'SELECT token_hash FROM scanners WHERE id = ?',
      [operator],
    );
    expect(row?.token_hash).toBeNull();
  });

  it('gives two joins at once two different rows', async () => {
    const k = await setupStaffLinkKit();
    const spare = await spareRow(k);
    const [a, b] = [await minted(k), await minted(k)];
    const [x, y] = await Promise.all([join(k, a), join(k, b)]);
    expect([x.status, y.status]).toEqual([200, 200]);
    const ids = [await idOf(x), await idOf(y)];
    expect(new Set(ids).size).toBe(2);
    expect(ids).toContain(spare);
  });

  it('lets only one of two joins at the limit take the one spare', async () => {
    const k = await setupStaffLinkKit();
    const spare = await spareRow(k);
    await limit(k, (await live(k)) ?? 0);
    const [a, b] = [await minted(k), await minted(k)];
    const results = await Promise.all([join(k, a), join(k, b)]);
    expect(results.filter((r) => r.status === 403)).toHaveLength(1);
    const won = results.filter((r) => r.status === 200);
    expect(won).toHaveLength(1);
    expect(await idOf(won[0] as Response)).toBe(spare);
    const paired = await all<{ id: string }>(
      k.kit.env.DB,
      `SELECT s.id FROM scanners s JOIN scanning_devices d ON d.scanner_id = s.id
       WHERE d.session_id = ? AND s.token_hash IS NOT NULL`,
      [k.sessionId],
    );
    expect(paired.map((r) => r.id)).toEqual([spare]);
  });
});
