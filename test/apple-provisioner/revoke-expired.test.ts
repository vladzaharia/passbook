import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { NOW, resetLedger, seedCertificate, seedPassType, stubApple } from './harness.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MANAGED = 'pass.mobile.passbook.acme';
const cert = (id: string, exp: string, owner = 'PT1') => ({
  id,
  type: 'certificates',
  attributes: { certificateType: 'PASS_TYPE_ID', expirationDate: exp, certificateContent: 'AAAA' },
  relationships: { passTypeId: { data: { type: 'passTypeIds', id: owner } } },
});

let deleteStatus = 204;
beforeEach(async () => {
  deleteStatus = 204;
  await resetLedger();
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
      cert('L2', '2027-01-01T00:00:00Z', 'PT2'),
      cert('N1', '2027-12-01T00:00:00Z', 'PT1'),
      cert('N2', '2027-12-01T00:00:00Z', 'PT2'),
    ];
    await seedCertificate('N1', 'PT1', 30 * DAY, true);
    await seedCertificate('N2', 'PT2', 30 * DAY, true);
    return stubApple((s) => {
      if (s.method === 'DELETE') return { status: deleteStatus };
      const one = certs.find((c) => s.path.startsWith(`/v1/certificates/${c.id}`));
      if (one) return { body: { data: one } };
      const owner = s.path.includes('PT2') ? 'PT2' : 'PT1';
      return {
        body: { data: certs.filter((c) => c.relationships.passTypeId.data.id === owner) },
      };
    });
  }

  it('freezes after two expired revokes, and records them as expired', async () => {
    const { api, clock } = await expiredCerts();
    await api.revokeCertificate('X1', 'compromised');
    clock.now += HOUR * 2;
    await api.revokeCertificate('X2', 'compromised');
    expect(await env.DB.prepare('SELECT reason FROM asc_freeze').first()).toEqual({
      reason: 'revokes_7d',
    });
    const rows = await env.DB.prepare('SELECT expired FROM asc_revocations').all();
    expect(rows.results.map((r) => r.expired)).toEqual([1, 1]);
  });

  const seedCalls = (expired: 0 | 1) => {
    const insert = env.DB.prepare(
      'INSERT INTO asc_calls (call_id, phase, method, at, expired) VALUES (?1, ?2, ?3, ?4, ?5)',
    );
    return env.DB.batch(
      [2, 4, 6].map((h) =>
        insert.bind(`x${h}`, 'start', 'revokeCertificate', NOW - h * HOUR - 61_000, expired),
      ),
    );
  };

  it('refuses an expired revoke when the daily cap is used up by live attempts', async () => {
    const { api, seen } = await expiredCerts();
    await seedCalls(0);
    await expect(api.revokeCertificate('X1', 'compromised')).rejects.toThrow(/^ASC_BUDGET/);
    expect(seen.some((s) => s.method === 'DELETE')).toBe(false);
  });

  it('counts expired attempts toward the daily cap of a live revoke', async () => {
    const { api, seen } = await expiredCerts();
    await seedCalls(1);
    await expect(api.revokeCertificate('L1', 'compromised')).rejects.toThrow(/^ASC_BUDGET/);
    expect(seen.some((s) => s.method === 'DELETE')).toBe(false);
  });

  it('takes the weekly slot of the pass type: a live revoke after an expired one is refused', async () => {
    const { api, clock, seen } = await expiredCerts();
    await api.revokeCertificate('X1', 'compromised');
    clock.now += 2 * HOUR;
    await expect(api.revokeCertificate('L1', 'compromised')).rejects.toThrow(/7 days/);
    expect(seen.filter((s) => s.method === 'DELETE')).toHaveLength(1);
  });

  it('freezes on one expired and one live revoke', async () => {
    const { api, clock } = await expiredCerts();
    await api.revokeCertificate('X1', 'compromised');
    clock.now += 2 * HOUR;
    await api.revokeCertificate('L2', 'compromised');
    expect(await env.DB.prepare('SELECT reason FROM asc_freeze').first()).toEqual({
      reason: 'revokes_7d',
    });
  });

  it('refuses an expired revoke while frozen, with ASC_FROZEN', async () => {
    const { api } = await expiredCerts();
    await env.DB.prepare(
      "INSERT INTO asc_freeze (id, at, reason) VALUES (1, 1, 'revokes_7d')",
    ).run();
    await expect(api.revokeCertificate('X1', 'compromised')).rejects.toThrow(/^ASC_FROZEN: /);
  });

  it('refuses an expired certificate whose replacement is not settled', async () => {
    await seedPassType(MANAGED, 'PT1');
    const certs = [cert('OLD', '2026-01-01T00:00:00Z'), cert('NEW', '2027-12-01T00:00:00Z')];
    const { api, seen } = stubApple((s) => {
      if (s.method === 'DELETE') return { status: 204 };
      return {
        body: { data: certs.find((c) => s.path.startsWith(`/v1/certificates/${c.id}`)) ?? certs },
      };
    });
    await expect(api.revokeCertificate('OLD', 'compromised')).rejects.toThrow(/^ASC_REFUSED/);
    expect(seen.some((s) => s.method === 'DELETE')).toBe(false);
  });

  describe('Apple refuses the DELETE', () => {
    const rows = async () =>
      (await env.DB.prepare('SELECT cert_id FROM asc_revocations').all()).results.map(
        (r) => r.cert_id,
      );

    it('403 gives the slot back and the retry reaches Apple, without a freeze', async () => {
      const { api, seen, clock } = await expiredCerts();
      deleteStatus = 403;
      await expect(api.revokeCertificate('L1', 'compromised')).rejects.toThrow(/^ASC_AUTH/);
      expect(await rows()).toEqual([]);
      clock.now += 2 * HOUR;
      await expect(api.revokeCertificate('L1', 'compromised')).rejects.toThrow(/^ASC_AUTH/);
      expect(seen.filter((s) => s.method === 'DELETE')).toHaveLength(2);
      expect(await env.DB.prepare('SELECT 1 FROM asc_freeze').first()).toBeNull();
    });

    it('403 on the second live revoke lifts the freeze it would have caused', async () => {
      const { api, clock } = await expiredCerts();
      await api.revokeCertificate('L1', 'compromised');
      clock.now += 2 * HOUR;
      deleteStatus = 403;
      await expect(api.revokeCertificate('L2', 'compromised')).rejects.toThrow(/^ASC_AUTH/);
      expect(await rows()).toEqual(['L1']);
      expect(await env.DB.prepare('SELECT 1 FROM asc_freeze').first()).toBeNull();
    });

    it('404 counts as already revoked and succeeds', async () => {
      const { api } = await expiredCerts();
      deleteStatus = 404;
      await api.revokeCertificate('L1', 'compromised');
      expect(await rows()).toEqual(['L1']);
    });

    it('503 keeps the slot', async () => {
      const { api } = await expiredCerts();
      deleteStatus = 503;
      await expect(api.revokeCertificate('L1', 'compromised')).rejects.toThrow(/^ASC_UPSTREAM/);
      expect(await rows()).toEqual(['L1']);
    });
  });
});
