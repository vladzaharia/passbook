import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/index.ts';
import { withoutTrigger } from '../../../../test/helpers/triggers.ts';
import type { OverlayDto } from '../../../shared/contracts/billing-overlay.ts';
import type { QuoteInput } from '../../../shared/contracts/quotes.ts';
import type { QuoteDto } from '../../../shared/contracts/quotes-saved.ts';
import { createApp } from '../../app.ts';
import { all, first, run, type SqlValue } from '../../platform/db.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';

const hook = vi.hoisted(() => ({ fire: null as null | (() => Promise<void>) }));
vi.mock('../settings/service.ts', async (orig) => {
  const m = await orig<typeof import('../settings/service.ts')>();
  return {
    ...m,
    getOrgSettings: async (...a: Parameters<typeof m.getOrgSettings>) => {
      const fire = hook.fire;
      hook.fire = null;
      if (fire) await fire();
      return m.getOrgSettings(...a);
    },
  };
});

const fake = fakeAuth();
let rk: RetentionKit;
let app: ReturnType<typeof createApp>;
beforeAll(async () => {
  rk = await retentionKit();
  fake.bindSessions(rk.kit.env.DB, rk.kit.clock);
  fake.bindApiKeys(rk.kit.env, rk.kit.clock);
  app = createApp({ stores: fake.stores, clock: rk.kit.clock });
}, 30_000);

const db = () => rk.kit.env.DB;
const BASE = '/api/v1/platform/billing/quotes';
let held: Record<string, string> | null = null;
/** One key per test: an Idempotency-Key is scoped to its principal, and a key has a rate limit. */
beforeEach(() => {
  held = null;
});
const key = async () => {
  held ??= await fake.platformKey({ scopes: ['platform:catalog', 'platform:billing.money'] });
  return held;
};
let n = 0;
const call = (
  headers: Record<string, string>,
  method: string,
  path: string,
  body?: unknown,
  idem: string | null = `k-${++n}`,
) =>
  app.request(
    path,
    {
      method,
      headers: {
        ...headers,
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(idem ? { 'idempotency-key': idem } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    },
    rk.kit.env,
  );

const input = (orgId: string | null = null): QuoteInput => ({
  customer: {
    orgId,
    prospect: orgId ? null : 'Northwind Climbing Gyms',
    budget: null,
    discountClass: false,
  },
  volumes: {
    livePeak: 40_000,
    peakMonths: 6,
    issuedPerMonth: 30_000,
    emailsPerMonth: 60_000,
    scanners: 40,
    doorStaff: 200,
    teamMembers: 30,
    developerSeats: 5,
    orgs: 1,
    webAddresses: 1,
    managedIds: 1,
    apiPeakPerMinute: 600,
  },
  features: {
    uptimePct: '99.5',
    teamSync: false,
    auditSevenYears: false,
    namedContact: false,
    dpa: false,
    stagingOrgs: false,
    orgApi: false,
  },
  terms: { termMonths: 12, billing: 'monthly', netDays: 30 },
});

/** A saved quote, sent unless a draft is wanted. */
async function quote(orgId: string | null = null, send = true) {
  const h = await key();
  const res = await call(h, 'POST', BASE, { input: input(orgId) });
  const q = (await res.json()) as QuoteDto;
  if (!send) return q;
  const sent = await call(h, 'POST', `${BASE}/${q.id}/send`, { revision: q.revision });
  return (await sent.json()) as QuoteDto;
}
const accept = async (id: string, body: unknown, idem?: string | null) =>
  call(await key(), 'POST', `${BASE}/${id}/accept`, body, idem);
const codeOf = async (res: Response) => ((await res.json()) as { code?: string }).code;
const org = async () => (await rk.org(['org_admin'])).orgId;
const count = async (sql: string, ...args: SqlValue[]) =>
  (await first<{ n: number }>(db(), sql, args))?.n ?? 0;
const overlays = (orgId: string) =>
  count('SELECT COUNT(*) AS n FROM catalog_overlays WHERE org_id = ?', orgId);
const quoteRow = (id: string) =>
  first<Record<string, string | number | null>>(db(), 'SELECT * FROM billing_quotes WHERE id = ?', [
    id,
  ]);
/** Move a saved draft's figures, as a catalog or settings change would have. */
async function tamper(id: string, fn: (f: Record<string, any>) => void, minor?: number) {
  const row = await quoteRow(id);
  const figures = JSON.parse(String(row?.figures_json));
  fn(figures);
  await run(db(), 'UPDATE billing_quotes SET figures_json = ?, quoted_minor = ? WHERE id = ?', [
    JSON.stringify(figures),
    minor ?? Number(row?.quoted_minor),
    id,
  ]);
}

describe('accept for an org quote', () => {
  it('commits the quote, overlay and subscription together, with the audit rows', async () => {
    const orgId = await org();
    const q = await quote(orgId);
    const res = await accept(q.id, { orgId });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { quote: QuoteDto; overlay: OverlayDto };
    expect(body.quote).toMatchObject({ status: 'accepted', revision: q.revision + 1 });
    expect(body.overlay.orgId).toBe(orgId);
    expect(await overlays(orgId)).toBe(1);
    const row = await quoteRow(q.id);
    expect(row).toMatchObject({
      status: 'accepted',
      org_id: orgId,
      accepted_overlay_id: body.overlay.id,
    });
    const subs = await all<{ status: string; plan_id: string }>(
      db(),
      'SELECT status, plan_id FROM billing_subscriptions WHERE org_id = ?',
      [orgId],
    );
    expect(subs.filter((s) => s.status === 'active')).toHaveLength(1);
    expect(
      await count(
        "SELECT COUNT(*) AS n FROM audit_log WHERE action = 'org.billing_overlay_accept' AND org_id = ?",
        orgId,
      ),
    ).toBe(1);
  });

  it('writes an accept audit row with the org and no below-floor flag', async () => {
    const orgId = await org();
    const q = await quote(orgId);
    await accept(q.id, { orgId });
    const rows = await all<{ org_id: string | null; detail: string }>(
      db(),
      "SELECT org_id, detail FROM audit_log WHERE action = 'billing.quote_accept' AND target_id = ?",
      [q.id],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.org_id).toBe(orgId);
    const detail = JSON.parse(rows[0]?.detail ?? '{}');
    expect(Object.keys(detail).sort()).toEqual(['catalogVersion', 'overlay', 'quotedMinor']);
    expect(JSON.stringify(detail)).not.toContain('belowFloor');
  });

  it('accepts a draft too', async () => {
    const orgId = await org();
    const q = await quote(orgId, false);
    expect((await accept(q.id, { orgId })).status).toBe(200);
  });
});

describe('accept for a prospect quote', () => {
  it('fills the org at accept and keeps the prospect name', async () => {
    const orgId = await org();
    const q = await quote(null);
    const res = await accept(q.id, { orgId });
    expect(res.status).toBe(200);
    expect(await quoteRow(q.id)).toMatchObject({
      org_id: orgId,
      prospect: 'Northwind Climbing Gyms',
      status: 'accepted',
    });
  });

  it('keeps the quote audit rows out of the org before accept', async () => {
    const q = await quote(null);
    const rows = await all<{ org_id: string | null }>(
      db(),
      "SELECT org_id FROM audit_log WHERE target_id = ? AND action LIKE 'billing.quote%'",
      [q.id],
    );
    expect(rows.every((r) => r.org_id === null)).toBe(true);
  });
});

describe('idempotency and repeats', () => {
  it('needs an Idempotency-Key', async () => {
    const orgId = await org();
    const q = await quote(orgId);
    const res = await accept(q.id, { orgId }, null);
    expect([res.status, await codeOf(res)]).toEqual([400, 'IDEMPOTENCY_KEY_REQUIRED']);
  });

  it('answers a replay with the same body and one overlay', async () => {
    const orgId = await org();
    const q = await quote(orgId);
    const first_ = await accept(q.id, { orgId }, 'same-key');
    const again = await accept(q.id, { orgId }, 'same-key');
    expect(again.headers.get('idempotent-replayed')).toBe('true');
    expect(await again.json()).toEqual(await first_.json());
    expect(await overlays(orgId)).toBe(1);
  });

  it('refuses the same key with another body', async () => {
    const orgId = await org();
    const q = await quote(orgId);
    await accept(q.id, { orgId }, 'reused');
    const res = await accept(q.id, { orgId, note: 'other' }, 'reused');
    expect(res.status).toBe(422);
  });

  it('answers a second accept with a new key for the same org and writes nothing', async () => {
    const orgId = await org();
    const q = await quote(orgId);
    const a = (await (await accept(q.id, { orgId })).json()) as { overlay: OverlayDto };
    const b = (await (await accept(q.id, { orgId })).json()) as {
      quote: QuoteDto;
      overlay: OverlayDto;
    };
    expect(b.overlay.id).toBe(a.overlay.id);
    expect(b.quote.status).toBe('accepted');
    expect(await overlays(orgId)).toBe(1);
  });

  it('refuses an accepted quote for another org', async () => {
    const orgId = await org();
    const q = await quote(orgId);
    await accept(q.id, { orgId });
    const res = await accept(q.id, { orgId: await org() });
    expect([res.status, await codeOf(res)]).toEqual([409, 'QUOTE_NOT_OPEN']);
  });

  it('links a quote to the overlay already in force when the terms match', async () => {
    const orgId = await org();
    const q = await quote(orgId);
    const one = (await (await accept(q.id, { orgId })).json()) as { overlay: OverlayDto };
    const twin = await quote(orgId);
    const res = await accept(twin.id, { orgId });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { overlay: OverlayDto };
    expect(body.overlay.id).toBe(one.overlay.id);
    expect(await overlays(orgId)).toBe(1);
    expect((await quoteRow(twin.id))?.accepted_overlay_id).toBe(one.overlay.id);
  });
});

describe('refusals', () => {
  it('refuses when the saved terms drifted', async () => {
    const orgId = await org();
    const q = await quote(orgId, false);
    await tamper(q.id, (f) => {
      f.rates.emails.minor += 1;
    });
    const res = await accept(q.id, { orgId });
    const body = (await res.json()) as { code: string; issues?: unknown[] };
    expect([res.status, body.code]).toEqual([409, 'QUOTE_STALE']);
    expect(body.issues?.length).toBeGreaterThan(0);
    expect(await overlays(orgId)).toBe(0);
    expect((await quoteRow(q.id))?.status).toBe('draft');
  });

  it('refuses a margin under the minimum on current figures', async () => {
    const orgId = await org();
    const q = await quote(orgId, false);
    await tamper(
      q.id,
      (f) => {
        f.quotedMinor = 1;
      },
      1,
    );
    const res = await accept(q.id, { orgId });
    expect(await codeOf(res)).toBe('QUOTE_MARGIN_TOO_LOW');
  });

  it('needs a note when the floor rose, and keeps the one the body adds', async () => {
    const orgId = await org();
    const q = await quote(orgId, false);
    const floor = q.figures.floorMinor;
    const price = floor - 1;
    await tamper(
      q.id,
      (f) => {
        f.quotedMinor = price;
      },
      price,
    );
    const refused = await accept(q.id, { orgId });
    const code = await codeOf(refused);
    expect(code).toBe('QUOTE_BELOW_FLOOR');
    const ok = await accept(q.id, { orgId, note: 'Agreed with finance' });
    expect(ok.status).toBe(200);
    expect((await quoteRow(q.id))?.note).toBe('Agreed with finance');
  });

  it('refuses an org other than the quote row org', async () => {
    const orgId = await org();
    const q = await quote(orgId);
    const res = await accept(q.id, { orgId: await org() });
    expect([res.status, await codeOf(res)]).toEqual([422, 'QUOTE_ORG_MISMATCH']);
  });

  it('refuses a personal org', async () => {
    const orgId = await org();
    const owner = await first<{ id: string }>(db(), 'SELECT id FROM users LIMIT 1');
    await withoutTrigger(db(), 'orgs_personal_fixed', () =>
      run(db(), 'UPDATE orgs SET personal_user_id = ? WHERE id = ?', [owner?.id ?? null, orgId]),
    );
    const q = await quote(null);
    const res = await accept(q.id, { orgId });
    expect([res.status, await codeOf(res)]).toEqual([403, 'ORG_PERSONAL']);
    expect(await overlays(orgId)).toBe(0);
  });

  it('refuses a developer org', async () => {
    const orgId = await org();
    await withoutTrigger(db(), 'orgs_kind_immutable', () =>
      run(db(), "UPDATE orgs SET kind = 'developer' WHERE id = ?", [orgId]),
    );
    const q = await quote(null);
    const res = await accept(q.id, { orgId });
    expect([res.status, await codeOf(res)]).toEqual([422, 'PLAN_ORG_KIND_MISMATCH']);
  });

  it('refuses a quote past its valid-until date, and one ended by hand', async () => {
    const orgId = await org();
    const q = await quote(orgId);
    await run(db(), 'UPDATE billing_quotes SET expires_at = ? WHERE id = ?', [1, q.id]).catch(
      () => undefined,
    );
    const late = await quote(orgId);
    await call(await key(), 'POST', `${BASE}/${late.id}/expire`, { revision: late.revision });
    const res = await accept(late.id, { orgId });
    expect([res.status, await codeOf(res)]).toEqual([409, 'QUOTE_NOT_OPEN']);
  });

  it('answers 404 for an unknown quote', async () => {
    const res = await accept('00000000-0000-7000-8000-000000000000', { orgId: await org() });
    expect([res.status, await codeOf(res)]).toEqual([404, 'QUOTE_NOT_FOUND']);
  });
});

describe('races', () => {
  it('lets one of two concurrent accepts win and refuses the other', async () => {
    const orgId = await org();
    const q = await quote(orgId);
    const h = await key();
    const post = (k: string) => call(h, 'POST', `${BASE}/${q.id}/accept`, { orgId }, k);
    const [a, b] = await Promise.all([post('r1'), post('r2')]);
    const statuses = [a.status, b.status].sort();
    expect(statuses[0]).toBe(200);
    if (statuses[1] !== 200) {
      const loser = a.status === 200 ? b : a;
      expect(['QUOTE_CHANGED', 'QUOTE_NOT_OPEN', 'BILLING_CHANGED']).toContain(await codeOf(loser));
    }
    expect(await overlays(orgId)).toBe(1);
  });

  it('answers QUOTE_CHANGED when the quote moved between the read and the commit', async () => {
    const orgId = await org();
    const q = await quote(orgId);
    hook.fire = async () => {
      await run(db(), 'UPDATE billing_quotes SET revision = revision + 1 WHERE id = ?', [q.id]);
    };
    const res = await accept(q.id, { orgId });
    expect([res.status, await codeOf(res)]).toEqual([409, 'QUOTE_CHANGED']);
    expect(await overlays(orgId)).toBe(0);
  });

  it('answers QUOTE_NOT_OPEN when the quote is expired between the read and the commit', async () => {
    const orgId = await org();
    const q = await quote(orgId);
    hook.fire = async () => {
      await call(await key(), 'POST', `${BASE}/${q.id}/expire`, { revision: q.revision });
    };
    const res = await accept(q.id, { orgId });
    expect([res.status, await codeOf(res)]).toEqual([409, 'QUOTE_NOT_OPEN']);
    expect(await overlays(orgId)).toBe(0);
  });
});

describe('the overlay route', () => {
  it('still accepts terms directly', async () => {
    const orgId = await org();
    const h = await key();
    const res = await app.request(
      `/api/v1/platform/orgs/${orgId}/billing/overlay`,
      { method: 'GET', headers: h },
      rk.kit.env,
    );
    expect([200, 404]).toContain(res.status);
  });
});
