import { describe, expect, it, vi } from 'vitest';
import { makeOrg } from '../../../../test/helpers/index.ts';
import { bump } from '../../platform/counters.ts';
import { all, first, run } from '../../platform/db.ts';
import { ipPrefix } from '../../platform/ip.ts';
import { hashJoinCode, JOIN_CODE_ALPHABET, JOIN_CODE_LENGTH } from './join-code.ts';
import { JOIN_FAILS_PER_IP, JOIN_PER_ORG } from './join-code-join.ts';
import { type StaffLinkKit, setupStaffLinkKit } from './staff-link-test-fixtures.ts';

const PHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/605.1 Version/17 Mobile';
const HOUR = 3_600_000;
let ipN = 1;
const device = () => ({
  'sec-fetch-site': 'same-origin',
  'user-agent': PHONE,
  'cf-connecting-ip': `203.0.113.${ipN++}`,
});

const mint = (k: StaffLinkKit, body: unknown = { family: 'staff' }, headers = k.admin) =>
  k.call('POST', `/scanning-sessions/${k.sessionId}/join-codes`, headers, body);
const join = (k: StaffLinkKit, joinCode: string, headers = device()) =>
  k.call('POST', '/scan/pair', headers, { joinCode });
const minted = async (k: StaffLinkKit) => {
  const res = await mint(k);
  expect(res.status).toBe(201);
  return (await res.json()) as { id: string; code: string; url: string; expiresAt: number };
};
const devices = (k: StaffLinkKit) =>
  all<{ id: string; device_role: string }>(
    k.kit.env.DB,
    `SELECT s.id, s.device_role FROM scanners s JOIN scanning_devices d ON d.scanner_id = s.id
     WHERE d.session_id = ? AND s.revoked_at IS NULL`,
    [k.sessionId],
  );
const auditCount = async (k: StaffLinkKit, action: string) =>
  (
    await first<{ n: number }>(
      k.kit.env.DB,
      'SELECT COUNT(*) AS n FROM audit_log WHERE org_id = ? AND action = ?',
      [k.kit.org.id, action],
    )
  )?.n ?? 0;

describe('minting', () => {
  it('returns the code once, stores only its hash, and audits the mint', async () => {
    const k = await setupStaffLinkKit();
    const made = await minted(k);
    expect(made.code).toHaveLength(JOIN_CODE_LENGTH);
    for (const ch of made.code) expect(JOIN_CODE_ALPHABET).toContain(ch);
    expect(made.url).toContain(`#join=${made.code}`);
    expect(made.expiresAt).toBeGreaterThan(k.kit.clock.now());
    const row = await first<{ code_hash: string; family: string }>(
      k.kit.env.DB,
      'SELECT code_hash, family FROM scan_join_codes WHERE id = ?',
      [made.id],
    );
    expect(row?.family).toBe('staff');
    expect(row?.code_hash).toBe(await hashJoinCode(k.kit.env, made.code));
    expect(row?.code_hash).not.toContain(made.code);
    expect(await auditCount(k, 'scan.join_code.create')).toBe(1);
  });

  it('lists id, family and expiry without the code or hash', async () => {
    const k = await setupStaffLinkKit();
    const made = await minted(k);
    const res = await k.call('GET', `/scanning-sessions/${k.sessionId}/join-codes`, k.admin);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain(made.code);
    expect(text).not.toContain('code_hash');
    const body = JSON.parse(text) as { items: Array<Record<string, unknown>> };
    expect(body.items).toHaveLength(1);
    expect(Object.keys(body.items[0] ?? {}).sort()).toEqual([
      'createdAt',
      'expiresAt',
      'family',
      'id',
    ]);
  });

  it('refuses a guest code, a device cookie and a person without console access', async () => {
    const k = await setupStaffLinkKit();
    const guest = await mint(k, { family: 'guest' });
    expect(guest.status).toBe(422);
    expect(((await guest.json()) as { code: string }).code).toBe('SCAN_JOIN_FAMILY_UNSUPPORTED');
    expect((await mint(k, { family: 'staff' }, k.login.headers)).status).toBeGreaterThanOrEqual(
      400,
    );
    expect((await mint(k, { family: 'staff' }, {})).status).toBe(401);
    expect(
      (await k.call('GET', `/scanning-sessions/${k.sessionId}/join-codes`, k.login.headers)).status,
    ).toBeGreaterThanOrEqual(400);
  });

  it('does not mint, list or revoke for a door of another org', async () => {
    const k = await setupStaffLinkKit();
    const other = await makeOrg(k.kit.fx);
    const seed = await k.kit.scanner();
    const doorId = k.kit.fx.ids.id();
    await run(
      k.kit.env.DB,
      `INSERT INTO scanning_sessions (id, org_id, mode, name, status, settings, time_zone, created_at, updated_at)
       SELECT ?, ?, mode, 'Other', 'active', settings, time_zone, 1, 1 FROM scanners WHERE id = ?`,
      [doorId, other.id, seed.id],
    );
    const mine = await minted(k);
    for (const [method, path, body] of [
      ['POST', `/scanning-sessions/${doorId}/join-codes`, { family: 'staff' }],
      ['GET', `/scanning-sessions/${doorId}/join-codes`, undefined],
      ['DELETE', `/scanning-sessions/${doorId}/join-codes/${mine.id}`, undefined],
    ] as const) {
      const res = await k.call(method, path, k.admin, body);
      expect(res.status).toBeGreaterThanOrEqual(400);
    }
    const n = await first<{ n: number }>(
      k.kit.env.DB,
      'SELECT COUNT(*) AS n FROM scan_join_codes WHERE session_id = ? AND revoked_at IS NULL',
      [k.sessionId],
    );
    expect(n?.n).toBe(1);
  });

  it('revokes once, audits it, and answers 404 for another door', async () => {
    const k = await setupStaffLinkKit();
    const made = await minted(k);
    const url = `/scanning-sessions/${k.sessionId}/join-codes/${made.id}`;
    expect((await k.call('DELETE', url, k.admin)).status).toBe(204);
    expect((await k.call('DELETE', url, k.admin)).status).toBe(204);
    expect(await auditCount(k, 'scan.join_code.revoke')).toBe(1);
    const missing = await k.call(
      'DELETE',
      `/scanning-sessions/${k.sessionId}/join-codes/${k.kit.fx.ids.id()}`,
      k.admin,
    );
    expect(missing.status).toBe(404);
    const list = await k.call('GET', `/scanning-sessions/${k.sessionId}/join-codes`, k.admin);
    expect(((await list.json()) as { items: unknown[] }).items).toHaveLength(0);
  });
});

describe('joining', () => {
  it('adds a Scanner at the door and pairs it in one step, auditing the join', async () => {
    const k = await setupStaffLinkKit();
    const made = await minted(k);
    const res = await join(k, made.code);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      scanner: { id: string; deviceRole: string };
      proposedType: string;
    };
    expect(body.proposedType).toBe('scanner');
    expect(res.headers.get('set-cookie')).toContain('HttpOnly');
    const rows = await devices(k);
    expect(rows.map((r) => r.id)).toEqual([body.scanner.id]);
    expect(rows[0]?.device_role).toBe('scan');
    expect(await auditCount(k, 'scan.device.join')).toBe(1);
  });

  it('accepts the code typed in lower case with separators', async () => {
    const k = await setupStaffLinkKit();
    const made = await minted(k);
    const typed =
      `${made.code.slice(0, 4)}-${made.code.slice(4, 8)} ${made.code.slice(8)}`.toLowerCase();
    expect((await join(k, typed)).status).toBe(200);
  });

  it('answers one error for unknown, malformed, expired, revoked and paused-door codes', async () => {
    const k = await setupStaffLinkKit();
    const db = k.kit.env.DB;
    const expired = await minted(k);
    const revoked = await minted(k);
    const paused = await minted(k);
    await run(db, 'UPDATE scan_join_codes SET expires_at = ? WHERE id = ?', [1, expired.id]);
    await run(db, 'UPDATE scan_join_codes SET revoked_at = 1 WHERE id = ?', [revoked.id]);
    await run(db, "UPDATE scanning_sessions SET status = 'paused' WHERE id = ?", [k.sessionId]);
    const seen: string[] = [];
    const spy = vi.spyOn(console, 'info').mockImplementation((l) => void seen.push(String(l)));
    const bodies: string[] = [];
    try {
      for (const code of ['ABCD2345JKMN', expired.code, revoked.code, paused.code]) {
        const res = await join(k, code);
        expect(res.status).toBe(400);
        const o = (await res.json()) as Record<string, unknown>;
        for (const key of ['instance', 'traceId', 'requestId']) delete o[key];
        bodies.push(JSON.stringify(o));
      }
    } finally {
      spy.mockRestore();
    }
    for (const b of bodies) expect(b).toBe(bodies[0]);
    expect(JSON.parse(bodies[0] ?? '{}').code).toBe('PAIRING_INVALID');
    expect(await devices(k)).toHaveLength(0);
  });

  it('keeps the code and its hash out of every log line', async () => {
    const k = await setupStaffLinkKit();
    const made = await minted(k);
    const hash = await hashJoinCode(k.kit.env, made.code);
    const lines: string[] = [];
    const sink = (l: unknown) => void lines.push(String(l));
    const spies = (['info', 'warn', 'error', 'log'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(sink),
    );
    try {
      expect((await join(k, made.code)).status).toBe(200);
      await join(k, 'ZZZZZZZZZZZZ');
      await run(k.kit.env.DB, 'UPDATE scan_join_codes SET revoked_at = 1 WHERE id = ?', [made.id]);
      expect((await join(k, made.code)).status).toBe(400);
      await k.call('GET', `/scanning-sessions/${k.sessionId}/join-codes`, k.admin);
    } finally {
      for (const s of spies) s.mockRestore();
    }
    expect(lines.length).toBeGreaterThan(0);
    for (const l of lines) {
      expect(l).not.toContain(made.code);
      expect(l).not.toContain(hash);
      expect(l).not.toContain('ZZZZZZZZZZZZ');
    }
  });
});

describe('limits', () => {
  it('stops guessing at the per-address miss limit but still opens for a live code', async () => {
    const k = await setupStaffLinkKit();
    const made = await minted(k);
    const now = k.kit.clock.now();
    const window = now - (now % HOUR);
    const headers = device();
    await bump(
      k.kit.env.DB,
      `scan:joinfail:${ipPrefix(headers['cf-connecting-ip'])}`,
      window,
      JOIN_FAILS_PER_IP,
    );
    const miss = await join(k, 'ABCD2345JKMN', headers);
    expect(miss.status).toBe(429);
    expect((await join(k, made.code, headers)).status).toBe(200);
  });

  it('stops joins at the per-org hourly limit', async () => {
    const k = await setupStaffLinkKit();
    const made = await minted(k);
    const now = k.kit.clock.now();
    const window = now - (now % HOUR);
    await bump(k.kit.env.DB, `scan:joinorg:${k.kit.org.id}`, window, JOIN_PER_ORG);
    const res = await join(k, made.code);
    expect(res.status).toBe(429);
    expect(await devices(k)).toHaveLength(0);
  });

  it('refuses a join over the plan device limit with the uniform error', async () => {
    const k = await setupStaffLinkKit();
    await k.kit.scanner();
    await run(
      k.kit.env.DB,
      `INSERT OR REPLACE INTO org_entitlement_overrides (org_id, key, value, expires_at, updated_at)
       VALUES (?, 'scanning.devices', '1', NULL, 1)`,
      [k.kit.org.id],
    );
    const made = await minted(k);
    const res = await join(k, made.code);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await devices(k)).toHaveLength(0);
  });
});

describe('the pairing-code body', () => {
  it('still answers the pairing-code error, and refuses both fields at once', async () => {
    const k = await setupStaffLinkKit();
    const res = await k.call('POST', '/scan/pair', device(), { code: 'ABCDEFGHJK' });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { code: string }).code).toBe('PAIRING_INVALID');
    const both = await k.call('POST', '/scan/pair', device(), {
      code: 'ABCDEFGHJK',
      joinCode: 'ABCD2345JKMN',
    });
    expect(both.status).toBe(422);
  });
});
