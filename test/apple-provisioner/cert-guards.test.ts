import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ledger,
  makeCsr,
  NOW,
  resetLedger,
  seedCertificate,
  seedPassType,
  stubApple,
} from './harness.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MANAGED = 'pass.mobile.passbook.acme';
const cert = (id: string, exp: string, owner = 'PT1') => ({
  id,
  type: 'certificates',
  attributes: { certificateType: 'PASS_TYPE_ID', expirationDate: exp, certificateContent: 'AAAA' },
  relationships: { passTypeId: { data: { type: 'passTypeIds', id: owner } } },
});

/** Apple with INUSE (older) and whatever the provisioner orders (newer). */
function apple() {
  const certs = [cert('INUSE', '2027-06-01T00:00:00Z')];
  return stubApple((s) => {
    if (s.method === 'POST') {
      const c = cert(`NEW${certs.length}`, '2027-12-01T00:00:00Z');
      certs.push(c);
      return { status: 201, body: { data: c } };
    }
    const one = certs.find((c) => s.path.startsWith(`/v1/certificates/${c.id}`));
    if (one) return { body: { data: one } };
    if (s.method === 'GET') return { body: { data: certs } };
    return { status: 204 };
  });
}

beforeEach(resetLedger);

describe('audit C MED-1: the provisioner enforces its own order limits', () => {
  it.each([['pass.im.plrs.wallet'], ['pass.mobile.passbook.wallet'], ['pass.com.example.other']])(
    'never orders a certificate for %s over RPC',
    async (identifier) => {
      await seedPassType(identifier, 'PLAT');
      const { api, seen } = apple();
      await expect(
        api.createCertificate('PLAT', await makeCsr(identifier), false, 'attacker'),
      ).rejects.toThrow(/^ASC_REFUSED/);
      expect(seen).toHaveLength(0);
      expect((await ledger()).at(-1)).toMatchObject({
        phase: 'refused',
        method: 'createCertificate',
      });
    },
  );

  it('allows 2 orders per pass type in 30 days, then refuses; a new window reopens it', async () => {
    await seedPassType(MANAGED, 'PT1');
    const { api, seen, clock } = apple();
    const csr = await makeCsr(MANAGED);
    await api.createCertificate('PT1', csr, false);
    await api.createCertificate('PT1', csr, false);
    await expect(api.createCertificate('PT1', csr, false)).rejects.toThrow(/^ASC_BUDGET/);
    expect(seen.filter((s) => s.method === 'POST')).toHaveLength(2);
    expect((await ledger()).at(-1)).toMatchObject({ phase: 'budget', method: 'createCertificate' });
    clock.now += 31 * DAY;
    await api.createCertificate('PT1', csr, false);
  });

  it('counts per pass type, not across types', async () => {
    await seedPassType(MANAGED, 'PT1');
    await seedPassType('pass.mobile.passbook.beta', 'PT2');
    const { api } = apple();
    await api.createCertificate('PT1', await makeCsr(MANAGED), false);
    await api.createCertificate('PT1', await makeCsr(MANAGED), false);
    await api.createCertificate('PT2', await makeCsr('pass.mobile.passbook.beta'), false);
  });

  it('records the order and logs a stable code; over half the daily budget logs budget_high at error', async () => {
    await seedPassType(MANAGED, 'PT1');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const { api } = apple();
      await api.createCertificate('PT1', await makeCsr(MANAGED), false);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('provisioner.cert_ordered'));
      const insert = env.DB.prepare(
        "INSERT INTO asc_calls (call_id, phase, method, at) VALUES ('x', 'start', 'listCertificates', ?)",
      );
      await env.DB.batch(
        Array.from({ length: 100 }, (_, i) => insert.bind(NOW - 61_000 - i * 1000)),
      );
      const { api: later } = stubApple(() => ({ body: { data: [] } }));
      await later.listCertificates('PT1');
      expect(error).toHaveBeenCalledWith(expect.stringContaining('provisioner.budget_high'));
    } finally {
      warn.mockRestore();
      error.mockRestore();
    }
    const row = await env.DB.prepare('SELECT * FROM asc_certificates').first();
    expect(row).toMatchObject({ pass_type_asc_id: 'PT1', activated_at: null });
  });
});

describe('audit C MED-2: revoke is guarded by the provisioner state', () => {
  it('refuses the audit scenario: order a newer certificate, then revoke the in-use one at once', async () => {
    await seedPassType(MANAGED, 'PT1');
    const { api, seen } = apple();
    await api.createCertificate('PT1', await makeCsr(MANAGED), false, 'x');
    await expect(api.revokeCertificate('INUSE', 'compromised', 'x')).rejects.toThrow(
      /^ASC_REFUSED: A replacement must be active/,
    );
    expect(seen.some((s) => s.method === 'DELETE')).toBe(false);
  });

  it('still refuses when the caller reports the new certificate active straight away', async () => {
    await seedPassType(MANAGED, 'PT1');
    const { api, seen } = apple();
    const out = await api.createCertificate('PT1', await makeCsr(MANAGED), false);
    await api.reportCertificateActive(out.ascId);
    await expect(api.revokeCertificate('INUSE', 'compromised')).rejects.toThrow(/^ASC_REFUSED/);
    expect(seen.some((s) => s.method === 'DELETE')).toBe(false);
  });

  it('refuses a replacement that is 8 days old but was never reported active', async () => {
    await seedPassType(MANAGED, 'PT1');
    const { api, seen, clock } = apple();
    await api.createCertificate('PT1', await makeCsr(MANAGED), false);
    clock.now += 8 * DAY;
    await expect(api.revokeCertificate('INUSE', 'compromised')).rejects.toThrow(/^ASC_REFUSED/);
    expect(seen.some((s) => s.method === 'DELETE')).toBe(false);
  });

  it('revokes once the replacement is 7 days old and active', async () => {
    await seedPassType(MANAGED, 'PT1');
    const { api, seen, clock } = apple();
    const out = await api.createCertificate('PT1', await makeCsr(MANAGED), false);
    await api.reportCertificateActive(out.ascId);
    clock.now += 7 * DAY + 1;
    await api.revokeCertificate('INUSE', 'compromised');
    expect(seen.some((s) => s.method === 'DELETE' && s.path === '/v1/certificates/INUSE')).toBe(
      true,
    );
  });

  it('refuses a replacement that is active but only 6 days old', async () => {
    await seedPassType(MANAGED, 'PT1');
    const { api, seen, clock } = apple();
    const out = await api.createCertificate('PT1', await makeCsr(MANAGED), false);
    await api.reportCertificateActive(out.ascId);
    clock.now += 6 * DAY;
    await expect(api.revokeCertificate('INUSE', 'compromised')).rejects.toThrow(/7 days/);
    expect(seen.some((s) => s.method === 'DELETE')).toBe(false);
  });

  it('skips the replacement age for an expired certificate that has a newer one', async () => {
    await seedPassType(MANAGED, 'PT1');
    const certs = [cert('OLD', '2026-01-01T00:00:00Z'), cert('NEW', '2027-12-01T00:00:00Z')];
    const { api, seen } = stubApple((s) => {
      if (s.method === 'DELETE') return { status: 204 };
      return {
        body: { data: certs.find((c) => s.path.startsWith(`/v1/certificates/${c.id}`)) ?? certs },
      };
    });
    await api.revokeCertificate('OLD', 'compromised');
    expect(seen.some((s) => s.method === 'DELETE')).toBe(true);
  });

  it('allows one revoke per pass type per 7 days', async () => {
    await seedPassType(MANAGED, 'PT1');
    await seedCertificate('NEWER', 'PT1', 30 * DAY, true);
    const certs = [
      cert('A', '2027-01-01T00:00:00Z'),
      cert('B', '2027-02-01T00:00:00Z'),
      cert('NEWER', '2027-12-01T00:00:00Z'),
    ];
    const { api, seen, clock } = stubApple((s) => {
      const one = certs.find((c) => s.path.startsWith(`/v1/certificates/${c.id}`));
      if (s.method === 'DELETE') return { status: 204 };
      return { body: { data: one ?? certs } };
    });
    await api.revokeCertificate('A', 'compromised');
    clock.now += 2 * HOUR;
    await expect(api.revokeCertificate('B', 'compromised')).rejects.toThrow(/7 days/);
    clock.now += 7 * DAY;
    await api.revokeCertificate('B', 'compromised');
    expect(seen.filter((s) => s.method === 'DELETE').map((s) => s.path)).toEqual([
      '/v1/certificates/A',
      '/v1/certificates/B',
    ]);
  });

  it('reportCertificateActive refuses a certificate of a platform or unlisted pass type', async () => {
    await seedPassType('pass.im.plrs.wallet', 'PLAT');
    const { api } = stubApple((s) => ({
      body: {
        data: cert(
          s.path.includes('PX') ? 'PX' : 'C9',
          '2027-01-01T00:00:00Z',
          s.path.includes('PX') ? 'NOPE' : 'PLAT',
        ),
      },
    }));
    await expect(api.reportCertificateActive('C9')).rejects.toThrow(/^ASC_REFUSED/);
    await expect(api.reportCertificateActive('PX')).rejects.toThrow(/^ASC_REFUSED/);
  });
});

describe('revoke freeze and daily cap', () => {
  /** Two pass types, each with an old certificate and a settled newer one. */
  async function twoTypes() {
    await seedPassType(MANAGED, 'PT1');
    await seedPassType('pass.mobile.passbook.beta', 'PT2');
    await seedCertificate('N1', 'PT1', 30 * DAY, true);
    await seedCertificate('N2', 'PT2', 30 * DAY, true);
    await seedCertificate('N3', 'PT1', 30 * DAY, true);
    const certs = [
      cert('A', '2027-01-01T00:00:00Z', 'PT1'),
      cert('B', '2027-01-01T00:00:00Z', 'PT2'),
      cert('C', '2027-01-01T00:00:00Z', 'PT1'),
      cert('N1', '2027-12-01T00:00:00Z', 'PT1'),
      cert('N2', '2027-12-01T00:00:00Z', 'PT2'),
    ];
    return stubApple((s) => {
      if (s.method === 'DELETE') return { status: 204 };
      const one = certs.find((c) => s.path.startsWith(`/v1/certificates/${c.id}`));
      if (one) return { body: { data: one } };
      const owner = s.path.includes('PT2') ? 'PT2' : 'PT1';
      return {
        body: { data: certs.filter((c) => c.relationships.passTypeId.data.id === owner) },
      };
    });
  }

  it('freezes after 2 revokes in 7 days and refuses further revokes, even later', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const { api, seen, clock } = await twoTypes();
      await api.revokeCertificate('A', 'compromised');
      clock.now += 2 * HOUR;
      await api.revokeCertificate('B', 'compromised');
      expect(error).toHaveBeenCalledWith(expect.stringContaining('provisioner.revoke_frozen'));
      expect(await env.DB.prepare('SELECT reason FROM asc_freeze').first()).toMatchObject({
        reason: 'revokes_7d',
      });
      clock.now += 30 * DAY;
      await expect(api.revokeCertificate('A', 'compromised')).rejects.toThrow(/^ASC_FROZEN: /);
      expect(seen.filter((s) => s.method === 'DELETE')).toHaveLength(2);
      await env.DB.prepare('DELETE FROM asc_freeze').run();
      await api.revokeCertificate('C', 'compromised');
    } finally {
      error.mockRestore();
    }
  });

  it('does not freeze when the two revokes are more than a week apart', async () => {
    const { api, clock } = await twoTypes();
    await api.revokeCertificate('A', 'compromised');
    clock.now += 8 * DAY;
    await api.revokeCertificate('B', 'compromised');
    expect(await env.DB.prepare('SELECT 1 FROM asc_freeze').first()).toBeNull();
  });

  it('caps revoke attempts at 3 per day across pass types', async () => {
    const { api, seen } = await twoTypes();
    const insert = env.DB.prepare(
      "INSERT INTO asc_calls (call_id, phase, method, at) VALUES ('x', 'start', 'revokeCertificate', ?)",
    );
    await env.DB.batch([2, 4, 6].map((h) => insert.bind(NOW - h * HOUR - 61_000)));
    await expect(api.revokeCertificate('A', 'compromised')).rejects.toThrow(/^ASC_BUDGET/);
    expect(seen.some((s) => s.method === 'DELETE')).toBe(false);
  });

  describe('expired certificates', () => {
    /** Expired superseded certificates (by the injected clock) and live ones on one pass type. */
    async function expiredCerts() {
      await seedPassType(MANAGED, 'PT1');
      await seedPassType('pass.mobile.passbook.beta', 'PT2');
      const certs = [
        cert('X1', '2026-01-01T00:00:00Z', 'PT1'),
        cert('X2', '2026-01-01T00:00:00Z', 'PT2'),
        cert('L1', '2027-01-01T00:00:00Z', 'PT1'),
        cert('N1', '2027-12-01T00:00:00Z', 'PT1'),
        cert('N2', '2027-12-01T00:00:00Z', 'PT2'),
      ];
      await seedCertificate('N1', 'PT1', 30 * DAY, true);
      return stubApple((s) => {
        if (s.method === 'DELETE') return { status: 204 };
        const one = certs.find((c) => s.path.startsWith(`/v1/certificates/${c.id}`));
        if (one) return { body: { data: one } };
        const owner = s.path.includes('PT2') ? 'PT2' : 'PT1';
        return {
          body: { data: certs.filter((c) => c.relationships.passTypeId.data.id === owner) },
        };
      });
    }

    it('does not freeze after two expired revokes, and records them as expired', async () => {
      const { api, clock } = await expiredCerts();
      await api.revokeCertificate('X1', 'compromised');
      clock.now += HOUR * 2;
      await api.revokeCertificate('X2', 'compromised');
      expect(await env.DB.prepare('SELECT 1 FROM asc_freeze').first()).toBeNull();
      const rows = await env.DB.prepare('SELECT expired FROM asc_revocations').all();
      expect(rows.results.map((r) => r.expired)).toEqual([1, 1]);
    });

    it('does not count expired revokes toward the daily cap', async () => {
      const { api, seen } = await expiredCerts();
      const insert = env.DB.prepare(
        "INSERT INTO asc_calls (call_id, phase, method, at, expired) VALUES ('x', 'start', 'revokeCertificate', ?, 1)",
      );
      await env.DB.batch([2, 4, 6].map((h) => insert.bind(NOW - h * HOUR - 61_000)));
      await api.revokeCertificate('X1', 'compromised');
      expect(seen.some((s) => s.method === 'DELETE')).toBe(true);
    });

    it('still freezes on a live revoke plus a live revoke after expired ones', async () => {
      const { api, clock } = await expiredCerts();
      await api.revokeCertificate('X1', 'compromised');
      clock.now += 8 * DAY;
      await api.revokeCertificate('L1', 'compromised');
      expect(await env.DB.prepare('SELECT 1 FROM asc_freeze').first()).toBeNull();
    });

    it('still refuses an expired revoke while frozen, with ASC_FROZEN', async () => {
      const { api } = await expiredCerts();
      await env.DB.prepare(
        "INSERT INTO asc_freeze (id, at, reason) VALUES (1, 1, 'revokes_7d')",
      ).run();
      await expect(api.revokeCertificate('X1', 'compromised')).rejects.toThrow(/^ASC_FROZEN: /);
    });
  });
});
